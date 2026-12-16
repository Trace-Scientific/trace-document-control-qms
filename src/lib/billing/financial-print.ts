// Printable HTML is a dependency-free document format; browsers can print to PDF.
function escapeHtml(value:unknown):string {
 const text=value instanceof Date?value.toISOString():value==null?"":String(value);
 return text.replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]??c));
}
export function printableFinancialDocument(rows:readonly (readonly unknown[])[]):Response {
 const title=escapeHtml(rows[0]?.[1]??"Financial document");
 const body=rows.slice(1).map(row=>"<tr>"+row.map(cell=>"<td>"+escapeHtml(cell)+"</td>").join("")+"</tr>").join("");
 const html='<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Trace QMS | '+title+'</title><style>@page{margin:14mm}body{font:12px Arial,sans-serif;color:#172b42;margin:24px}header{border-bottom:3px solid #245a91;padding-bottom:12px;margin-bottom:20px}h1{font-size:24px;margin:0}h2{font-size:18px}table{border-collapse:collapse;width:100%;table-layout:auto}td{border-bottom:1px solid #d5dce5;padding:8px;overflow-wrap:anywhere}tr{break-inside:avoid}tr:nth-child(even){background:#f3f6fa}footer{margin-top:24px;color:#475569}</style></head><body><header><h1>Trace QMS</h1><p>Trace Scientific LLC</p></header><h2>'+title+'</h2><table>'+body+'</table><footer>Confidential customer financial record. Print using your browser to save as PDF.</footer></body></html>';
 return new Response(html,{headers:{"Content-Type":"text/html; charset=utf-8","Content-Disposition":"attachment; filename=trace-qms-financial-document.html","Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff","Content-Security-Policy":"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; sandbox"}});
}
