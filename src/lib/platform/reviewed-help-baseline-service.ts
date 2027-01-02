import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { requirePlatformAuthorization, type PlatformAuthorizationContext } from "@/lib/platform/authorization";
import { HelpContentConflictError, HelpContentNotFoundError, HelpContentValidationError } from "@/lib/platform/help-content";
import { getManualSourceManifest, sourceFingerprint } from "./manual-source-manifest";
import { REVIEWED_HELP_BASELINE } from "@/lib/platform/reviewed-help-baseline";

async function audit(tx:Prisma.TransactionClient, context:PlatformAuthorizationContext, action:string, entityType:string, entityId:string, reason:string, metadata:Prisma.InputJsonObject={}) {
  await tx.$executeRaw(Prisma.sql`
    INSERT INTO "PlatformAuditEvent" ("id","actorIdentityId","actorMembershipId","action","entityType","entityId","reason","metadata")
    VALUES (gen_random_uuid(),${context.platformIdentityId}::uuid,${context.platformMembershipId}::uuid,${action},${entityType},${entityId}::uuid,${reason},${JSON.stringify(metadata)}::jsonb)
  `);
}

type BaselinePublicationState = "NEEDS_ASSEMBLY" | "READY" | "CURRENT" | "ARCHIVED" | "NEWER_PUBLISHED";

type BaselineArticle = {
  slug: string;
  id: string | null;
  status: "DRAFT" | "PUBLISHED" | "ARCHIVED" | null;
  publishedRevisionId: string | null;
  publishedRevisionNumber: number | null;
  reviewedRevisionId: string | null;
  reviewedRevisionNumber: number | null;
};

const baselineSlugs = REVIEWED_HELP_BASELINE.map((article) => article.slug);

async function readBaseline(tx: Prisma.TransactionClient) {
  const source = REVIEWED_HELP_BASELINE.map((article) =>
    Prisma.sql`(${article.slug}, ${article.body}, ${article.changeSummary})`,
  );
  const rows = await tx.$queryRaw<BaselineArticle[]>(Prisma.sql`
    SELECT source.slug, ha."id", ha."status"::text AS "status", ha."publishedRevisionId",
           published."revisionNumber" AS "publishedRevisionNumber",
           reviewed."id" AS "reviewedRevisionId", reviewed."revisionNumber" AS "reviewedRevisionNumber"
    FROM (VALUES ${Prisma.join(source)}) AS source(slug, body, change_summary)
    LEFT JOIN "HelpArticle" ha ON ha."slug" = source.slug
    LEFT JOIN "HelpArticleRevision" published ON published."id" = ha."publishedRevisionId"
    LEFT JOIN LATERAL (
      SELECT har."id", har."revisionNumber"
      FROM "HelpArticleRevision" har
      WHERE har."articleId" = ha."id" AND har."body" = source.body AND har."changeSummary" = source.change_summary
      ORDER BY (har."id" IS NOT DISTINCT FROM ha."publishedRevisionId") DESC, har."revisionNumber" DESC
      LIMIT 1
    ) reviewed ON true
  `);
  const bySlug = new Map(rows.map((row) => [row.slug, row]));
  return REVIEWED_HELP_BASELINE.map((article) => {
    const row = bySlug.get(article.slug)!;
    return { ...row, title: article.title, publicationState: publicationState(row) };
  });
}

function publicationState(row: BaselineArticle): BaselinePublicationState {
  if (row.status === "ARCHIVED") return "ARCHIVED";
  if (!row.reviewedRevisionId) return "NEEDS_ASSEMBLY";
  if (row.status !== "PUBLISHED") return "READY";
  if (row.publishedRevisionId === row.reviewedRevisionId) return "CURRENT";
  if (row.publishedRevisionNumber !== null && row.reviewedRevisionNumber !== null &&
      row.publishedRevisionNumber > row.reviewedRevisionNumber) return "NEWER_PUBLISHED";
  return "READY";
}

export class ReviewedHelpBaselineService {
  async status(context: PlatformAuthorizationContext) {
    requirePlatformAuthorization(context, { permission: "platform.help.manage" });
    return (await readBaseline(db)).map((article) => ({
      slug: article.slug,
      title: article.title,
      status: article.status ?? "MISSING",
      published: article.status === "PUBLISHED",
      publicationState: article.publicationState,
      reviewedRevisionNumber: article.reviewedRevisionNumber,
      publishedRevisionNumber: article.publishedRevisionNumber,
    }));
  }

  preview(context: PlatformAuthorizationContext, slug: string) {
    requirePlatformAuthorization(context, { permission: "platform.help.manage" });
    const article = REVIEWED_HELP_BASELINE.find((item) => item.slug === slug);
    if (!article) throw new HelpContentNotFoundError("Reviewed Help article not found");
    const { title, summary, body, changeSummary } = article;
    return { slug, title, summary, body, changeSummary, sha256: sourceFingerprint(article) };
  }

  async assemble(context:PlatformAuthorizationContext, reason:string, expectedSourceDigest?: string) {
    requirePlatformAuthorization(context,{permission:"platform.help.manage"});
    if(!reason.trim()) throw new HelpContentValidationError("A reason is required");
    const sourceDigest = getManualSourceManifest().sourceDigest;
    if (expectedSourceDigest !== sourceDigest) throw new HelpContentConflictError("Documentation source changed. Refresh the candidate preview before assembly.");
    return db.$transaction(async(tx)=>{
      await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtext('reviewed-help-baseline'))`);
      let created=0,revised=0;
      for(let i=0;i<REVIEWED_HELP_BASELINE.length;i+=1){
        const item=REVIEWED_HELP_BASELINE[i];
        const categoryRows=await tx.$queryRaw<Array<{id:string}>>(Prisma.sql`SELECT "id" FROM "HelpCategory" WHERE "code"=${item.categoryCode} LIMIT 1`);
        let categoryId=categoryRows[0]?.id;
        if(!categoryId){
          const rows=await tx.$queryRaw<Array<{id:string}>>(Prisma.sql`
            INSERT INTO "HelpCategory" ("id","code","name","displayOrder","updatedAt")
            VALUES (gen_random_uuid(),${item.categoryCode},${item.categoryName},${i},CURRENT_TIMESTAMP) RETURNING "id"
          `);
          categoryId=rows[0].id;
        }
        const articles=await tx.$queryRaw<Array<{id:string;status:string}>>(Prisma.sql`SELECT "id","status"::text AS "status" FROM "HelpArticle" WHERE "slug"=${item.slug} FOR UPDATE`);
        if (articles[0]?.status === "ARCHIVED") continue;
        let articleId=articles[0]?.id;
        if(!articleId){
          const rows=await tx.$queryRaw<Array<{id:string}>>(Prisma.sql`
            INSERT INTO "HelpArticle" ("id","categoryId","slug","title","summary","status","updatedAt")
            VALUES (gen_random_uuid(),${categoryId}::uuid,${item.slug},${item.title},${item.summary},'DRAFT',CURRENT_TIMESTAMP) RETURNING "id"
          `);
          articleId=rows[0].id; created+=1;
        }
        const identical=await tx.$queryRaw<Array<{id:string}>>(Prisma.sql`
          SELECT "id" FROM "HelpArticleRevision" WHERE "articleId"=${articleId}::uuid AND "body"=${item.body} AND "changeSummary"=${item.changeSummary} LIMIT 1
        `);
        if(!identical[0]){
          const next=await tx.$queryRaw<Array<{n:number}>>(Prisma.sql`SELECT COALESCE(MAX("revisionNumber"),0)+1 AS "n" FROM "HelpArticleRevision" WHERE "articleId"=${articleId}::uuid`);
          const [revision] = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
            INSERT INTO "HelpArticleRevision" ("id","articleId","revisionNumber","body","changeSummary","createdByIdentityId","createdByMembershipId")
            VALUES (gen_random_uuid(),${articleId}::uuid,${next[0].n},${item.body},${item.changeSummary},${context.platformIdentityId}::uuid,${context.platformMembershipId}::uuid)
            RETURNING "id"
          `);
          if (articles[0]) {
            await tx.$executeRaw(Prisma.sql`
              UPDATE "HelpArticle" SET "lockVersion" = "lockVersion"+1, "updatedAt" = CURRENT_TIMESTAMP
              WHERE "id" = ${articleId}::uuid
            `);
          }
          await tx.$executeRaw(Prisma.sql`
            INSERT INTO "HelpArticleEvent" ("id","articleId","revisionId","action","actorIdentityId","actorMembershipId","reason")
            VALUES (gen_random_uuid(),${articleId}::uuid,${revision.id}::uuid,${articles[0] ? "REVISION_CREATED" : "CREATED"},
                    ${context.platformIdentityId}::uuid,${context.platformMembershipId}::uuid,${reason})
          `);
          revised+=1;
        }
      }
      await audit(tx,context,"help.reviewed_baseline.assembled","HelpArticle",context.platformIdentityId,reason,{articleCount:REVIEWED_HELP_BASELINE.length,created,revised,sourceDigest});
      return {articleCount:REVIEWED_HELP_BASELINE.length,created,revised,sourceDigest};
    });
  }

  async publish(context: PlatformAuthorizationContext, reason: string, expectedSourceDigest?: string) {
    requirePlatformAuthorization(context, { permission: "platform.help.manage" });
    if (!reason.trim()) throw new HelpContentValidationError("A reason is required");
    const sourceDigest = getManualSourceManifest().sourceDigest;
    if (expectedSourceDigest !== sourceDigest) throw new HelpContentConflictError("Documentation source changed. Refresh the candidate preview before publication.");
    return db.$transaction(async (tx) => {
      await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtext('reviewed-help-baseline'))`);
      const locked = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
        SELECT "id" FROM "HelpArticle" WHERE "slug" = ANY(${baselineSlugs}::text[])
        ORDER BY "slug" FOR UPDATE
      `);
      const rows = await readBaseline(tx);
      const missing = rows.find((article) => article.publicationState === "NEEDS_ASSEMBLY");
      if (missing) throw new HelpContentValidationError(`Reviewed article ${missing.slug} has not been assembled`);
      const lockedIds = new Set(locked.map(({ id }) => id));
      const ready = rows.filter((article) => article.publicationState === "READY");
      for (const article of ready) {
        if (!article.id || !article.reviewedRevisionId || !lockedIds.has(article.id)) {
          throw new HelpContentConflictError();
        }
        await tx.$executeRaw(Prisma.sql`
          UPDATE "HelpArticle"
          SET "status" = 'PUBLISHED', "publishedRevisionId" = ${article.reviewedRevisionId}::uuid,
              "publishedAt" = CURRENT_TIMESTAMP, "lockVersion" = "lockVersion"+1, "updatedAt" = CURRENT_TIMESTAMP
          WHERE "id" = ${article.id}::uuid
        `);
        await tx.$executeRaw(Prisma.sql`
          INSERT INTO "HelpArticleEvent" ("id","articleId","revisionId","action","actorIdentityId","actorMembershipId","reason")
          VALUES (gen_random_uuid(),${article.id}::uuid,${article.reviewedRevisionId}::uuid,'PUBLISHED',
                  ${context.platformIdentityId}::uuid,${context.platformMembershipId}::uuid,${reason})
        `);
        await audit(tx, context, "help.article.published", "HelpArticle", article.id, reason, {
          slug: article.slug,
          revisionId: article.reviewedRevisionId,
          revisionNumber: article.reviewedRevisionNumber,
          previousRevisionId: article.publishedRevisionId,
          source: "reviewed-launch-baseline",
          sourceDigest,
        });
      }
      return { published: ready.length, sourceDigest };
    });
  }
}
