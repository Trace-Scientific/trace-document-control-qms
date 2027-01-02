// Manual disposable-local console only. No provider or notification credential
// reads, no networking other than the explicit loopback database connection.
import {PrismaClient} from "@prisma/client";
import {createServer} from "vite";
let server,db;
try{
  if(process.env.TRACE_QMS_COMMERCIAL_REHEARSAL_MODE!=="ISOLATED_SYNTHETIC_COMMERCIAL_REHEARSAL_ONLY"||process.env.CI||process.env.NODE_ENV==="production")throw Error("Disabled");
  const parts=[];let size=0;
  for await(const chunk of process.stdin){size+=chunk.length;if(size>32768)throw Error("Input limit");parts.push(chunk);}
  const input=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(parts,size)));
  server=await createServer({configFile:false,server:{middlewareMode:true,watch:null},appType:"custom",logLevel:"silent"});
  const runner=await server.ssrLoadModule("/src/lib/billing/commercial-settlement-rehearsal-console.ts");
  const cmd=runner.commercialConsoleCommand.safeParse(input),url=runner.commercialConsoleDatabaseUrl(process.env.TRACE_QMS_STRIPE_ACCEPTANCE_DATABASE_URL);
  if(!cmd.success||!url)throw Error("Invalid input or local database");
  db=new PrismaClient({datasourceUrl:url});
  const result=await runner.runCommercialRehearsalConsole(db,cmd.data);
  process.stdout.write(JSON.stringify(result)+"\n");
  if(!["PREPARED","RECORDED","APPROVED","POSTED","PREVIEW","REVIEWED","REVERSED","REPORTED","ADJUSTMENT_PREPARED","ADJUSTMENT_PREVIEW","ADJUSTMENT_PROPOSED","ADJUSTMENT_DECIDED","ADJUSTMENT_REVOKED","ADJUSTMENT_EXECUTED","ADJUSTMENT_VERIFIED","ADJUSTMENT_REPORTED","ADJUSTMENT_RECOVERY_OBSERVED"].includes(result.kind))process.exitCode=2;
}catch{process.stderr.write("Commercial rehearsal command denied or unavailable. No live payment, provider or delivery operation is supported.\n");process.exitCode=2;}
finally{await db?.$disconnect().catch(()=>undefined);await server?.close().catch(()=>undefined);}
