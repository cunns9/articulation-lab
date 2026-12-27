// Compares what the app heard with a practice script, and adds punctuation to raw speech.
(root=>{
const NUM={0:"zero",1:"one",2:"two",3:"three",4:"four",5:"five",6:"six",7:"seven",8:"eight",9:"nine",10:"ten",11:"eleven",12:"twelve",13:"thirteen",14:"fourteen",15:"fifteen",16:"sixteen",17:"seventeen",18:"eighteen",19:"nineteen",20:"twenty",30:"thirty",40:"forty",50:"fifty",60:"sixty",70:"seventy",80:"eighty",90:"ninety"};
// "6:00" and "p.m." are how speech recognition writes "6" and "PM".
const tidy=t=>String(t||"").replace(/[\u2018\u2019]/g,"'").replace(/\b(\d{1,2}):00\b/g,"$1").replace(/\b([ap])\.\s?m\b\.?/gi,(_,l)=>l.toUpperCase()+"M");
function tokens(t){
 const s=tidy(t),found=[...s.matchAll(/[\p{L}\p{N}]+(?:'[\p{L}\p{N}]+)*/gu)];
 return found.map((m,i)=>{
   const raw=m[0],k=raw.toLowerCase(),end=m.index+raw.length;
   const after=s.slice(end,i+1<found.length?found[i+1].index:s.length).replace(/["\u201c\u201d()]/g,"").replace(/\s+/g," ");
   return{raw,key:NUM[k]||k,after};
 });
}

function compareScript(script,heard){
 const a=tokens(script),b=tokens(heard),n=a.length,m=b.length;
 const D=Array.from({length:n+1},()=>new Array(m+1).fill(Infinity)),B=Array.from({length:n+1},()=>new Array(m+1).fill(null));
 D[0][0]=0;
 const relax=(i,j,cost,step)=>{if(cost<D[i][j]){D[i][j]=cost;B[i][j]=step}};
 for(let i=0;i<=n;i++)for(let j=0;j<=m;j++){
   if(i&&j){const same=a[i-1].key===b[j-1].key;relax(i,j,D[i-1][j-1]+(same?0:1.5),[1,1,same?"same":"changed"])}
   // "CarPlay" and "car play" are the same words, just spaced differently.
   if(i&&j>1&&a[i-1].key===b[j-2].key+b[j-1].key)relax(i,j,D[i-1][j-2],[1,2,"same"]);
   if(i>1&&j&&a[i-2].key+a[i-1].key===b[j-1].key)relax(i,j,D[i-2][j-1],[2,1,"same"]);
   if(i)relax(i,j,D[i-1][j]+1,[1,0,"skipped"]);
   if(j)relax(i,j,D[i][j-1]+1,[0,1,"added"]);
 }
 const ops=[];let i=n,j=m,matched=0;
 const join=x=>x.map(w=>w.raw).join(" ");
 while(i||j){
   const [di,dj,type]=B[i][j];
   ops.push({type,script:join(a.slice(i-di,i)),heard:join(b.slice(j-dj,j)),spoken:a.slice(i-di,i)});
   if(type==="same")matched+=di;
   i-=di;j-=dj;
 }
 ops.reverse();
 const count=t=>ops.filter(o=>o.type===t).length;
 return{ops,matched,total:n,percent:n?Math.round(matched/n*100):0,skipped:count("skipped"),added:count("added"),changed:count("changed")};
}

// With a script: keep the words that were heard, and borrow the script's punctuation.
function punctuateFromScript(script,heard){
 let out="";
 for(const o of compareScript(script,heard).ops){
   if(o.type==="same")out+=o.spoken.map(w=>w.raw+w.after).join("");
   else if(o.type==="changed")out+=o.heard+o.spoken[0].after;
   else if(o.type==="added")out+=(/[\s-]$/.test(out)||!out?"":" ")+o.heard+" ";
   else{
     const stop=(o.spoken[0].after.match(/[.!?]/)||[])[0];
     if(stop&&out.trim()&&!/[.!?]$/.test(out.trim()))out=out.trim().replace(/[,;:-]+$/,"")+stop+" ";
   }
 }
 out=out.replace(/\s+/g," ").trim();
 return out&&!/[.!?]$/.test(out)?out.replace(/[,;:-]+$/,"")+".":out;
}

// Without a script: each pause ended a segment, so decide what mark fits between them.
const LINK=/^(and|or|because|which|that|who|where|to|for|with|as|than|of)\b/i;
const OPENER=/^(when|if|after|before|while|because|although|since|once)\b/i;
const HANGING=/\b(a|an|the|to|for|with|of|and|but|or|because|which|my|your|their|his|her|our|is|are|was|were|i|um|uh)$/i;
function punctuateFromPauses(segments){
 const segs=segments.map(s=>String(s).replace(/\s+/g," ").trim()).filter(Boolean);
 const count=s=>s.split(" ").length,cap=s=>s.charAt(0).toUpperCase()+s.slice(1);
 let out="",start=0;
 segs.forEach((s,i)=>{
   if(!i){out=cap(s);return}
   const prev=segs[i-1];
   if(HANGING.test(prev)){out+=" "+s;return}
   const comma=LINK.test(s)||(start===i-1&&OPENER.test(prev))||count(prev)<3||count(s)<3;
   if(comma){out+=(/[.,!?]$/.test(out)?" ":", ")+s;return}
   out+=(/[.!?]$/.test(out)?" ":". ")+cap(s);start=i;
 });
 out=out.replace(/\bi\b(?=\s|'|$)/g,"I");
 return out&&!/[.!?]$/.test(out)?out.replace(/,$/,"")+".":out;
}
Object.assign(root,{compareScript,punctuateFromScript,punctuateFromPauses});
if(typeof module!=="undefined")module.exports={compareScript,punctuateFromScript,punctuateFromPauses};
})(typeof window!=="undefined"?window:globalThis);
