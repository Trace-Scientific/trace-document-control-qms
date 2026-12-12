import { NextRequest, NextResponse } from "next/server";
import { authenticateRequest, AuthenticationRequiredError } from "@/lib/security/authenticated-request";
import { helpRecommendations } from "@/lib/help/help-recommendations";
import { HelpContentService } from "@/lib/platform/help-content";

const content = new HelpContentService();
const safeContexts = new Set(["help","documents","review-queue","administration","records","personnel","training","quality","laboratory","reporting","billing"]);

export async function GET(request: NextRequest) {
  const headers = { "Cache-Control": "private, no-store" };
  try {
    const context = await authenticateRequest(request);
    const requested = new URL(request.url).searchParams.get("context") ?? "help";
    const pageContext = safeContexts.has(requested) ? requested : "help";
    const recommendations = helpRecommendations(context, pageContext);
    const published = await content.listPublishedArticleSlugs(recommendations.map(item => item.articleSlug));
    return NextResponse.json({ data: recommendations.filter(item => published.has(item.articleSlug)), pageContext }, { headers });
  } catch (error) {
    if (error instanceof AuthenticationRequiredError) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401, headers });
    }
    return NextResponse.json({ error: "Help recommendations could not be loaded" }, { status: 500, headers });
  }
}
