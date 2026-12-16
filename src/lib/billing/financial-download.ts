// CSV exports use explicit columns and protect spreadsheet consumers from formula injection.
export function financialCsv(rows:readonly (readonly unknown[])[]):string {
 return rows.map(row=>row.map(value=>{
 let cell=value instanceof Date?value.toISOString():value==null?"":String(value);
 if(typeof value==="string"&&/^[\s\uFEFF]*[=+\-@]|^[\t\r\n]/u.test(cell))cell="'"+cell;
 return '"'+cell.replaceAll('"','""')+'"';
 }).join(",")).join("\r\n")+"\r\n";
}
export function financialDownload(filename:string,rows:readonly (readonly unknown[])[]):Response {
 return new Response(financialCsv(rows),{headers:{
 "Content-Type":"text/csv; charset=utf-8",
 "Content-Disposition":'attachment; filename="'+filename+'"',
 "Cache-Control":"private, no-store",
 "X-Content-Type-Options":"nosniff"
 }});
}
