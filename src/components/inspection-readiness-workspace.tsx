"use client";
import Link from "next/link";
import { useEffect,useRef,useState } from "react";
import { readinessDisclaimer,readinessItemUrl,readinessPacketLimit,readinessPageSize,readinessSourceInfo,type ReadinessSource,type ReadinessView,type ReadinessSection } from "@/lib/reporting/inspection-readiness";
const endpoint="/api/reporting/inspection-readiness";
type PacketReceipt={id:string;capturedAt:string;sourceKeys:ReadinessSource[];payloadSha256:string;created?:boolean};
type PacketPage={rows:PacketReceipt[];hasMore:boolean;page:number};
type PendingCapture={requestId:string;sourceKeys:ReadinessSource[]};
async function request<T>(path:string,options?:RequestInit):Promise<T>{
  const response=await fetch(path,{cache:"no-store",credentials:"same-origin",...options});
  const body=await response.json().catch(()=>null);
  if(!response.ok||!body?.data)throw new Error(body?.error??"Unable to load inspection readiness.");
  return body.data;
}
function Records({section,asOf}:{section:ReadinessSection;asOf:string}){
  if(!section.items.length)return <p>No matching records in this view.</p>;
  return <div className="table-wrap"><table aria-label={readinessSourceInfo[section.source].label+" readiness records"}>
    <thead><tr><th>Reference</th><th>Review item</th><th>Due (UTC)</th><th>Record</th></tr></thead>
    <tbody>{section.items.map(item=><tr key={[item.id,item.parentId,item.secondaryId,item.issue].join(":")}>
      <th scope="row">{item.reference}</th><td>{item.issue}{item.attention&&<p>Review priority</p>}</td>
      <td>{item.dueOn??"—"}{item.dueOn&&item.dueOn<asOf.slice(0,10)&&<p>Past due</p>}</td>
      <td><Link href={readinessItemUrl(section.source,item)} prefetch={false}>Open source workspace</Link></td>
    </tr>)}</tbody>
  </table></div>;
}
export function InspectionReadinessWorkspace(){
  const [overview,setOverview]=useState<ReadinessView>(),[detail,setDetail]=useState<ReadinessView>();
  const [source,setSource]=useState<ReadinessSource>(),[page,setPage]=useState(1),[revision,setRevision]=useState(0);
  const [loading,setLoading]=useState(true),[detailLoading,setDetailLoading]=useState(false),[error,setError]=useState(""),[detailError,setDetailError]=useState("");
  const [selected,setSelected]=useState<ReadinessSource[]>([]),[pending,setPending]=useState<PendingCapture>(),[saving,setSaving]=useState(false),[captureError,setCaptureError]=useState(""),[notice,setNotice]=useState("");
  const [packets,setPackets]=useState<PacketPage>(),[packetPage,setPacketPage]=useState(1),[packetRevision,setPacketRevision]=useState(0),[packetLoading,setPacketLoading]=useState(false),[packetError,setPacketError]=useState("");
  const captureLock=useRef(false);
  const reload=()=>{setLoading(true);setDetailLoading(!!source);setPacketLoading(!!overview?.canCapture);setError("");setDetailError("");setPacketError("");setRevision(v=>v+1);setPacketRevision(v=>v+1);};
  useEffect(()=>{
    const controller=new AbortController();
    void request<ReadinessView>(endpoint,{signal:controller.signal}).then(data=>{
      if(controller.signal.aborted)return;
      setOverview(data);setSelected(previous=>previous.filter(key=>data.sections.some(s=>s.source===key)));setLoading(false);
    }).catch(e=>{if(!controller.signal.aborted){setOverview(undefined);setError(e instanceof Error?e.message:"Unable to load readiness.");setLoading(false);}});
    return ()=>controller.abort();
  },[revision]);
  useEffect(()=>{
    if(!source)return;
    const controller=new AbortController();
    void request<ReadinessView>(endpoint+"?"+new URLSearchParams({source,page:String(page)}),{signal:controller.signal}).then(data=>{
      if(controller.signal.aborted)return;
      const section=data.sections[0],lastPage=Math.min(10000,Math.max(1,Math.ceil((section?.total??0)/readinessPageSize)));
      if(section&&!section.items.length&&page>lastPage){setPage(lastPage);return;}
      setDetail(data);setDetailLoading(false);
    }).catch(e=>{if(!controller.signal.aborted){setDetail(undefined);setDetailError(e instanceof Error?e.message:"Unable to load records.");setDetailLoading(false);}});
    return ()=>controller.abort();
  },[source,page,revision]);
  useEffect(()=>{
    if(!overview?.canCapture)return;
    const controller=new AbortController();
    void request<PacketPage>(endpoint+"/packets?page="+packetPage,{signal:controller.signal}).then(data=>{
      if(!controller.signal.aborted){setPackets(data);setPacketLoading(false);}
    }).catch(e=>{if(!controller.signal.aborted){setPackets(undefined);setPacketError(e instanceof Error?e.message:"Unable to load packet history.");setPacketLoading(false);}});
    return ()=>controller.abort();
  },[overview?.canCapture,packetPage,packetRevision]);
  const chooseSource=(key?:ReadinessSource)=>{if(key===source&&page===1)return;setSource(key);setPage(1);setDetail(undefined);setDetailError("");setDetailLoading(!!key);};
  const choosePage=(next:number)=>{setPage(next);setDetailLoading(true);setDetail(undefined);setDetailError("");};
  const selectedAllowed=!!overview&&(pending?.sourceKeys??selected).every(key=>overview.sections.some(s=>s.source===key));
  async function capture(){
    if(captureLock.current||!overview?.canCapture||loading||(!pending&&(!selected.length||!selectedAllowed)))return;
    const command=pending??{requestId:crypto.randomUUID(),sourceKeys:[...selected]};
    if(command.sourceKeys.some(key=>!overview.sections.some(s=>s.source===key)))return;
    captureLock.current=true;setSaving(true);setPending(command);setCaptureError("");setNotice("");
    try{
      const saved=await request<PacketReceipt>(endpoint+"/packets",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(command)});
      if(saved.id!==command.requestId)throw new Error("Capture reference not confirmed.");
      setPending(undefined);setNotice(saved.created===false?"Existing packet recovered.":"Readiness packet captured and recorded.");
      setPacketPage(1);setPacketLoading(true);setPacketRevision(v=>v+1);
    }catch(e){setCaptureError((e instanceof Error?e.message:"Capture was not confirmed.")+" Retry the same capture reference, or refresh packet history before starting a new capture.");}
    finally{captureLock.current=false;setSaving(false);}
  }
  return <section className="workspace-section reporting-workspace" aria-labelledby="inspection-readiness-heading">
    <div className="workspace-heading"><div><h2 id="inspection-readiness-heading">Inspection readiness</h2>
      <p>Review outstanding records across your authorized QMS modules and capture dated inspection references.</p></div>
      <button type="button" className="secondary-button" disabled={loading||saving} onClick={reload}>Refresh readiness</button></div>
    <p>{readinessDisclaimer}</p>
    {loading&&<p role="status">Loading inspection readiness…</p>}{error&&<p role="alert">{error}</p>}
    {!loading&&!error&&overview&&<>
      <p>Live view captured {new Date(overview.asOf).toLocaleString()} · {overview.sections.length} accessible categories.</p>
      <div className="stat-grid reporting-stat-grid">
        {overview.sections.map(section=><article key={section.source}>
          <strong>{section.total}</strong><span>{readinessSourceInfo[section.source].label}</span>
          <span>{section.overdue} past due</span>
          <button className="secondary-button" type="button" onClick={()=>chooseSource(section.source)}>Review records</button>
        </article>)}
      </div>
      {source&&<section className="card module-section-stack">
        <div className="section-heading"><h3>{readinessSourceInfo[source].label}</h3>
          <button type="button" className="secondary-button" onClick={()=>chooseSource()}>Close detail</button></div>
        <p>{readinessSourceInfo[source].description}</p><p>Open the original record where a focused link exists; otherwise open the source register and locate the recorded reference.</p>
        {detailLoading&&<p role="status">Loading source register…</p>}{detailError&&<p role="alert">{detailError}</p>}
        {!detailLoading&&detail?.sections[0]&&<>
          <p>{detail.sections[0].total} records · {detail.sections[0].overdue} past due · Captured {new Date(detail.asOf).toLocaleString()}</p>
          <ul>{detail.sections[0].byIssue.map(row=><li key={row.issue}>{row.issue}: {row.count}</li>)}</ul>
          <Records section={detail.sections[0]} asOf={detail.asOf}/>
          <div className="module-action-row"><button type="button" disabled={page===1} onClick={()=>choosePage(page-1)}>Previous</button>
            <span>Page {page}</span><button type="button" disabled={page*readinessPageSize>=detail.sections[0].total||page>=10000} onClick={()=>choosePage(page+1)}>Next</button></div>
        </>}
      </section>}
      {overview.canCapture&&<section className="card module-section-stack">
        <h3>Capture consolidated inspection packet</h3>
        <p>Choose the categories for a new immutable snapshot. All matching counts and up to {readinessPacketLimit} prioritized references per category will be included in the ZIP file. The packet is not a signature, certification, or replacement for the original evidence.</p>
        <div className="module-action-row"><button className="secondary-button" type="button" disabled={!!pending||saving} onClick={()=>setSelected(overview.sections.map(s=>s.source))}>Select all accessible</button>
          <button className="secondary-button" type="button" disabled={!!pending||saving} onClick={()=>setSelected([])}>Clear selection</button></div>
        <fieldset disabled={!!pending||saving}>
          <legend>Included categories</legend>{overview.sections.map(s=><label key={s.source}>
            <input type="checkbox" checked={selected.includes(s.source)} onChange={e=>setSelected(previous=>e.target.checked?[...previous,s.source]:previous.filter(key=>key!==s.source))}/>
            {readinessSourceInfo[s.source].label}
          </label>)}
        </fieldset>
        <div className="module-action-row"><button type="button" disabled={saving||!selectedAllowed||(!pending&&!selected.length)} onClick={()=>void capture()}>{saving?"Capturing…":pending?"Retry same capture":"Capture packet"}</button>
          {pending&&!saving&&<button type="button" className="secondary-button" onClick={()=>{setPending(undefined);setCaptureError("");setPacketLoading(true);setPacketRevision(v=>v+1);}}>Stop retrying and review history</button>}</div>
        {pending&&!selectedAllowed&&<p role="alert">A required category is no longer available. Review packet history before starting a new capture.</p>}
        {captureError&&<p role="alert">{captureError}</p>}{notice&&<p role="status">{notice}</p>}
        <h3>Captured packets</h3>
        <p>Only packets whose entire selected scope you can still access are listed. Each download rechecks authorization and verifies the captured snapshot hash.</p>
        {packetLoading&&<p role="status">Loading packet history…</p>}{packetError&&<p role="alert">{packetError}</p>}
        {!packetLoading&&packets&&<>
          {packets.rows.length===0?<p>No captured packets available.</p>:<div className="table-wrap"><table aria-label="Inspection packet history"><thead><tr><th>Captured</th><th>Included categories</th><th>Snapshot reference</th><th>Download</th></tr></thead>
            <tbody>{packets.rows.map(row=><tr key={row.id}><td>{new Date(row.capturedAt).toLocaleString()}</td><td>{row.sourceKeys.map(key=>readinessSourceInfo[key].label).join(", ")}</td>
              <td title={row.payloadSha256}><code>{row.payloadSha256.slice(0,16)}…</code></td><td><a href={endpoint+"/packets?packetId="+encodeURIComponent(row.id)}>Download ZIP</a></td></tr>)}</tbody></table></div>}
          <div className="module-action-row"><button type="button" disabled={packetPage===1||saving} onClick={()=>{setPacketLoading(true);setPacketPage(p=>p-1);}}>Previous</button><span>Page {packetPage}</span>
            <button type="button" disabled={!packets.hasMore||packetPage>=10000||saving} onClick={()=>{setPacketLoading(true);setPacketPage(p=>p+1);}}>Next</button></div>
        </>}
      </section>}
    </>}
  </section>;
}
