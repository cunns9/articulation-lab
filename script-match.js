// Compares what the app heard with a practice script, word by word.
(root=>{
const NUM={0:"zero",1:"one",2:"two",3:"three",4:"four",5:"five",6:"six",7:"seven",8:"eight",9:"nine",10:"ten",11:"eleven",12:"twelve",13:"thirteen",14:"fourteen",15:"fifteen",16:"sixteen",17:"seventeen",18:"eighteen",19:"nineteen",20:"twenty",30:"thirty",40:"forty",50:"fifty",60:"sixty",70:"seventy",80:"eighty",90:"ninety"};
const tokens=t=>(String(t||"").replace(/[\u2018\u2019]/g,"'").match(/[\p{L}\p{N}]+(?:'[\p{L}\p{N}]+)*/gu)||[])
 .map(raw=>{const k=raw.toLowerCase();return{raw,key:NUM[k]||k}});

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
   ops.push({type,script:join(a.slice(i-di,i)),heard:join(b.slice(j-dj,j))});
   if(type==="same")matched+=di;
   i-=di;j-=dj;
 }
 ops.reverse();
 const count=t=>ops.filter(o=>o.type===t).length;
 return{ops,matched,total:n,percent:n?Math.round(matched/n*100):0,skipped:count("skipped"),added:count("added"),changed:count("changed")};
}
root.compareScript=compareScript;
if(typeof module!=="undefined")module.exports={compareScript};
})(typeof window!=="undefined"?window:globalThis);
