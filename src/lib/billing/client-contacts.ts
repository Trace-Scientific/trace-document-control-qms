import type { NextRequest } from "next/server";
import type { z } from "zod";
import { withClientBillingScope } from "./client-authorization";
import { billingContactsInput } from "./client-contact-input";
type ContactRecord={contacts:unknown;version:number};
export class BillingContactConflict extends Error {}
export async function getBillingContacts(request:NextRequest){
 return withClientBillingScope(request,"billing.contacts.manage",async(tx,scope)=>{
 const rows=await tx.$queryRaw<ContactRecord[]>`
 SELECT "contacts","version" FROM "ClientBillingContacts" WHERE "customerAccountId"=${scope.customerAccountId}::uuid
 `;
 return rows[0]??{contacts:[],version:0};
 });
}
export async function saveBillingContacts(request:NextRequest,input:z.infer<typeof billingContactsInput>){
 const v=billingContactsInput.parse(input);
 return withClientBillingScope(request,"billing.contacts.manage",async(tx,scope)=>{
 await tx.$executeRaw`
 INSERT INTO "ClientBillingContacts" ("customerAccountId") VALUES (${scope.customerAccountId}::uuid)
 ON CONFLICT ("customerAccountId") DO NOTHING
 `;
 const rows=await tx.$queryRaw<ContactRecord[]>`
 SELECT "contacts","version" FROM "ClientBillingContacts" WHERE "customerAccountId"=${scope.customerAccountId}::uuid FOR UPDATE
 `;
 const previous=rows[0];
 if(!previous||previous.version!==v.expectedVersion)throw new BillingContactConflict();
 const next=JSON.stringify(v.contacts);
 const updated=await tx.$queryRaw<ContactRecord[]>`
 UPDATE "ClientBillingContacts" SET "contacts"=${next}::jsonb,"version"="version"+1,"updatedAt"=CURRENT_TIMESTAMP
 WHERE "customerAccountId"=${scope.customerAccountId}::uuid AND "version"=${v.expectedVersion}
 RETURNING "contacts","version"
 `;
 if(updated.length!==1)throw new BillingContactConflict();
 await tx.$executeRaw`
 INSERT INTO "ClientBillingContactChange" ("customerAccountId","actorUserId","version","previousContacts","nextContacts")
 VALUES (${scope.customerAccountId}::uuid,${scope.userId}::uuid,${updated[0].version},${JSON.stringify(previous.contacts)}::jsonb,${next}::jsonb)
 `;
 return updated[0];
 });
}
