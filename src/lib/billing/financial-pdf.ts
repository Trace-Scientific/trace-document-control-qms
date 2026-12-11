// Bounded, text-only PDF renderer. No external resources or executable PDF actions.
export class UnsupportedPdfText extends Error {}
// WinAnsi assigns these characters to the printable slots between 0x80 and 0x9f.
const winAnsiExtensions = "€\0‚ƒ„…†‡ˆ‰Š‹Œ\0Ž\0\0‘’“”•–—˜™š›œ\0žŸ";

function literal(value: string): string {
  let encoded = "";
  for (const character of value) {
    const code = character.charCodeAt(0);
    if (code >= 0x20 && code <= 0x7e) {
      encoded += /[\\()]/.test(character) ? "\\" + character : character;
      continue;
    }
    const extension = winAnsiExtensions.indexOf(character);
    const byte = code >= 0xa0 && code <= 0xff ? code : extension >= 0 && code !== 0 ? 0x80 + extension : null;
    if (byte === null) throw new UnsupportedPdfText("Use printable HTML for characters outside WinAnsi");
    // Octal escapes keep the PDF stream ASCII so its byte offsets stay exact.
    encoded += "\\" + byte.toString(8).padStart(3, "0");
  }
  return "(" + encoded + ")";
}

function lines(text: string): string[] {
  return text.normalize("NFC").replace(/[\r\n\t]/g, " ").match(/[\s\S]{1,86}/g) ?? [""];
}
export function financialPdf(rows:readonly (readonly unknown[])[]):Uint8Array{
 const title=String(rows[0]?.[1]??"Financial document");
 const body=rows.slice(1).flatMap(row=>[...lines(row.map(v=>v instanceof Date?v.toISOString():v==null?"":String(v)).join(" | ")),""]);
 if(body.length>10000)throw new Error("PDF document too large");
 const pages:string[][]=[];
 for(let i=0;i<Math.max(1,body.length);i+=40)pages.push(body.slice(i,i+40));
 const objects:string[]=["<< /Type /Catalog /Pages 2 0 R >>","", "<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>"];
 const kids:number[]=[];
 for(const [index,page] of pages.entries()){
 const pageId=objects.length+1,streamId=pageId+1;kids.push(pageId);
 const text=(value:string,x:number,y:number,size:number)=>"BT /F1 "+size+" Tf "+x+" "+y+" Td "+literal(value)+" Tj ET\n";
 const stream="0.063 0.137 0.247 rg\n"+text("Trace QMS | Trace Scientific LLC",36,754,16)+text(title,36,727,12)+"0 0 0 rg\n"+page.map((v,i)=>text(v,36,695-i*15,10)).join("")+text("Confidential customer financial record | Page "+(index+1)+" of "+pages.length,36,35,9);
 objects.push("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents "+streamId+" 0 R >>","<< /Length "+stream.length+" >>\nstream\n"+stream+"endstream");
 }
 objects[1]="<< /Type /Pages /Count "+kids.length+" /Kids ["+kids.map(id=>id+" 0 R").join(" ")+"] >>";
 let pdf="%PDF-1.4\n";const offsets=[0];
 for(const [i,obj] of objects.entries()){offsets.push(pdf.length);pdf+=(i+1)+" 0 obj\n"+obj+"\nendobj\n";}
 const xref=pdf.length;
 pdf+="xref\n0 "+offsets.length+"\n0000000000 65535 f \n"+offsets.slice(1).map(n=>String(n).padStart(10,"0")+" 00000 n \n").join("")+"trailer\n<< /Size "+offsets.length+" /Root 1 0 R >>\nstartxref\n"+xref+"\n%%EOF\n";
 return new TextEncoder().encode(pdf);
}
export function pdfFinancialDownload(filename:string,rows:readonly (readonly unknown[])[]):Response{
 const bytes=financialPdf(rows);
 return new Response(new Uint8Array(bytes).buffer,{headers:{"Content-Type":"application/pdf","Content-Disposition":"attachment; filename="+filename.replace(/\.csv$/,".pdf"),"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"}});
}
