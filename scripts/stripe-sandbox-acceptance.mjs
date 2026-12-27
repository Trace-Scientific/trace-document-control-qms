// Run manually on a disposable local database. Never run in CI or a deployed
// QMS container; never set these variables on Railway. No normal app imports.
import { PrismaClient } from "@prisma/client";
import { createServer } from "vite";

const limit=400000;
let server,db;
try {
  if(process.env.TRACE_QMS_STRIPE_ACCEPTANCE_MODE!=="ISOLATED_SYNTHETIC_STRIPE_TEST_ONLY"||process.env.CI||process.env.NODE_ENV==="production")throw new Error("Disabled");
  // Read exactly one bounded JSON command from stdin, no shell arguments.
  const parts=[];let size=0;
  for await(const chunk of process.stdin){size+=chunk.length;if(size>limit)throw new Error("Input limit");parts.push(chunk);}
  const input=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(parts,size)));
  server=await createServer({configFile:false,server:{middlewareMode:true,watch:null},appType:"custom",logLevel:"silent"});
  const runner=await server.ssrLoadModule("/src/lib/billing/stripe-sandbox-acceptance-console.ts");
  const command=runner.acceptanceCommand.safeParse(input);
  const url=runner.localAcceptanceDatabaseUrl(process.env.TRACE_QMS_STRIPE_ACCEPTANCE_DATABASE_URL);
  if(!command.success||!url)throw new Error("Invalid input or local database");
  const policy=JSON.parse(process.env.TRACE_QMS_STRIPE_ACCEPTANCE_POLICY??"null");
  const localOnly=["prepare","inspect","authorizeObservation"].includes(command.data.action);
  const creds=localOnly?null:JSON.parse(process.env.TRACE_QMS_STRIPE_ACCEPTANCE_CREDENTIALS??"null");
  const keyText=localOnly?"":process.env.TRACE_QMS_STRIPE_ACCEPTANCE_AES256_KEY??"";
  const keys=Buffer.from(keyText,"base64");
  if(!localOnly&&(keys.length!==32||keys.toString("base64")!==keyText))throw new Error("Missing explicit key");
  db=new PrismaClient({datasourceUrl:url});
  const result=await runner.runStripeSandboxAcceptance(db,policy,creds,command.data,{clock:()=>new Date(),fetch:(url,init)=>fetch(url,init),keys,privateTerminal:process.stdout.isTTY===true});
  process.stdout.write(JSON.stringify(result)+"\n");
  if(!["PREPARED","INSPECTED","READY","OPENED","RECORDED","ISSUED","RESUMED","HELD_REVIEWED","ALREADY_REVIEWED"].includes(result.kind))process.exitCode=2;
} catch {
  // Never print the provider response, command body, connection URL or secrets.
  process.stderr.write("Stripe sandbox acceptance command denied or unavailable. No live payment action is supported.\n");
  process.exitCode=2;
} finally {
  await db?.$disconnect().catch(()=>undefined);
  await server?.close().catch(()=>undefined);
}
