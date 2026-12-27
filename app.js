
(()=>{
const $=id=>document.getElementById(id);
const KEY="articulationLabSessionsV3";

let sessions=[]; try{sessions=JSON.parse(localStorage.getItem(KEY)||"[]")}catch{}
let stream=null,recorder=null,chunks=[],blobUrl=null,seconds=0,timerId=null;
let recognition=null,recognizing=false,segments=[],pendingWords="",transcriptEdited=false;
let recordedMode=null;
let audioCtx=null,analyser=null,source=null,monitorId=null;
let silenceStart=null,hasSpoken=false,pauseDurations=[],speechSamples=0,quietSamples=0;
let attemptNumber=1,lastAnalysis=null,pauseCaptured=false;

const promptBanks={
conversation:["Tell me about something you recently learned and why it mattered to you.","Describe a conversation that changed your perspective.","What is something you wish people asked you about more often?"],
storytelling:["Tell a story about a small decision that had a bigger effect than expected.","Describe a moment when your first impression changed.","Tell a story about a mistake that taught you something useful."],
professional:["Explain a project you are proud of to someone outside your field.","Give a concise update on a project that is behind schedule.","Describe a difficult decision and how you approached it."],
impromptu:["What is something people often overcomplicate?","Is consistency more important than motivation?","What makes a day feel productive?"],
persuasion:["Make the case for scheduling recovery time deliberately.","Argue for one change that would make meetings more useful.","Convince someone to try a habit that has helped you."],
explain:["Explain correlation versus causation with a real-world example.","Explain a recommendation system to someone nontechnical.","Explain a process using three main points and one example."]
};
const followups=["What makes you say that?","Can you give a specific example?","What happened next?","Why does that matter?","What would you do differently now?"];
const fillers=["um","uh","erm","like","you know","basically","actually","literally","kind of","sort of","i mean"];
const words=t=>(String(t).toLowerCase().match(/\b[\w’'-]+\b/g)||[]);
const esc=s=>String(s||"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#039;"}[c]));
const persist=()=>localStorage.setItem(KEY,JSON.stringify(sessions));
const avg=s=>(Object.values(s).reduce((a,b)=>a+b,0)/4).toFixed(1);

$("newPrompt").onclick=()=>{stopScript();let a=promptBanks[$("goal").value];$("promptText").textContent=a[Math.floor(Math.random()*a.length)]};
$("followup").onclick=()=>{stopScript();$("promptText").textContent="Follow-up: "+followups[Math.floor(Math.random()*followups.length)]};

const SCRIPTS_KEY="articulationLabScriptsV1";
let scripts=[]; try{scripts=JSON.parse(localStorage.getItem(SCRIPTS_KEY)||"[]")}catch{}
let activeScript=null;
const persistScripts=()=>localStorage.setItem(SCRIPTS_KEY,JSON.stringify(scripts));

function renderScripts(selected=""){
 const sel=$("scriptSelect");sel.innerHTML='<option value="">New script</option>';
 scripts.forEach(s=>{const o=document.createElement("option");o.value=s.id;o.textContent=s.name;sel.appendChild(o)});
 sel.value=selected;
 $("scriptDelete").hidden=!selected;
}
function stopScript(){
 activeScript=null;$("scriptStop").hidden=true;$("scriptResult").hidden=true;
 $("scriptStatus").textContent="Scripts stay on this device.";
}
$("scriptSelect").onchange=()=>{
 const s=scripts.find(x=>String(x.id)===$("scriptSelect").value);
 $("scriptName").value=s?s.name:"";$("scriptText").value=s?s.text:"";
 $("scriptDelete").hidden=!s;
};
$("scriptUse").onclick=()=>{
 const text=$("scriptText").value.trim();
 if(!text){$("scriptStatus").textContent="Paste a script first.";return}
 const name=$("scriptName").value.trim()||"My script";
 let s=scripts.find(x=>String(x.id)===$("scriptSelect").value);
 if(s){s.name=name;s.text=text}else{s={id:Date.now(),name,text};scripts.push(s)}
 persistScripts();renderScripts(String(s.id));
 activeScript=s;$("scriptName").value=name;$("scriptStop").hidden=false;
 $("promptText").textContent=`My script: ${name}`;
 $("scriptStatus").textContent=`Saved. Your next recording will be compared with "${name}".`;
};
$("scriptStop").onclick=()=>{stopScript();$("newPrompt").click()};
$("scriptDelete").onclick=()=>{
 const id=$("scriptSelect").value;
 scripts=scripts.filter(x=>String(x.id)!==id);persistScripts();renderScripts();
 $("scriptName").value="";
 // The text stays in the box, so a mistaken delete can be saved again.
 const wasActive=activeScript&&String(activeScript.id)===id;
 if(wasActive){stopScript();$("newPrompt").click()}
 $("scriptStatus").textContent="Deleted. The text is still in the box if you want to save it again.";
};
function showScriptMatch(text){
 if(!activeScript){$("scriptResult").hidden=true;return null}
 const r=compareScript(activeScript.text,text);
 $("scriptPercent").textContent=`${r.percent}%`;
 $("scriptSummary").textContent=`${r.matched} of ${r.total} words · ${r.skipped} skipped · ${r.added} added · ${r.changed} changed`;
 $("scriptDiff").innerHTML=r.ops.map(o=>o.type==="same"?esc(o.script)
   :o.type==="changed"?`<span class="changed">${esc(o.script)} → ${esc(o.heard)}</span>`
   :o.type==="skipped"?`<span class="skipped">${esc(o.script)}</span>`
   :`<span class="added">+${esc(o.heard)}</span>`).join(" ");
 $("scriptResult").hidden=false;
 return r;
}

const voiceOnly=()=>$("recordMode").value==="voice";
function labelMode(){
 $("cameraBtn").textContent=voiceOnly()?"Enable microphone":"Enable camera";
 $("downloadBtn").textContent=(recordedMode||$("recordMode").value)==="voice"?"Save audio":"Save video";
}
$("recordMode").onchange=()=>{
 if(stream){stream.getTracks().forEach(t=>t.stop());stream=null}
 $("cameraBtn").disabled=false;$("recordBtn").disabled=true;labelMode();
 if(!blobUrl){$("preview").srcObject=null;$("previewState").textContent=voiceOnly()?"Microphone not enabled":"Camera not enabled"}
 $("status").textContent=voiceOnly()?"Voice only: the camera stays off.":"Camera and microphone remain in your browser.";
};

function chooseMime(){
 const candidates=voiceOnly()?["audio/mp4","audio/webm;codecs=opus","audio/webm"]:[
  "video/mp4;codecs=h264,aac","video/mp4","video/webm;codecs=vp8,opus","video/webm"
 ];
 if(!window.MediaRecorder)return null;
 for(const c of candidates){try{if(MediaRecorder.isTypeSupported(c))return c}catch{}}
 return "";
}

async function enableCamera(force=false){
 try{
   if(force&&stream){stream.getTracks().forEach(t=>t.stop());stream=null}
   if(!stream||stream.getTracks().some(t=>t.readyState==="ended")){
     stream=await navigator.mediaDevices.getUserMedia({video:voiceOnly()?false:{facingMode:"user"},audio:true});
   }
   await showLivePreview();
   $("cameraBtn").disabled=true;$("cameraBtn").textContent=voiceOnly()?"Microphone ready":"Camera ready";
   $("recordBtn").disabled=false;$("recordingState").textContent="Ready";
   $("status").textContent=voiceOnly()?"Microphone is ready. The camera is off.":"Live camera is ready.";
 }catch(e){
   $("status").textContent=voiceOnly()?"Microphone permission was not granted.":"Camera/microphone permission was not granted. You can switch to Voice only.";
   $("previewState").textContent=voiceOnly()?"Microphone unavailable":"Camera unavailable";
 }
}
$("cameraBtn").onclick=()=>enableCamera(true);

async function showLivePreview(){
 const v=$("preview");
 try{v.pause()}catch{}
 v.srcObject=null;
 v.removeAttribute("src");
 v.load();
 if(blobUrl){URL.revokeObjectURL(blobUrl);blobUrl=null}
 v.controls=false;v.muted=true;
 v.srcObject=stream;
 $("previewState").textContent=voiceOnly()?"LIVE · VOICE ONLY":"LIVE";
 try{await v.play()}catch{}
 $("downloadBtn").disabled=true;
}

function setupRecognition(){
 const SR=window.SpeechRecognition||window.webkitSpeechRecognition;
 if(!SR)return;
 recognition=new SR();recognition.continuous=true;recognition.interimResults=true;recognition.lang="en-US";
 recognition.onresult=e=>{
   let finalChunk="",interim="";
   for(let i=e.resultIndex;i<e.results.length;i++){
     const t=e.results[i][0].transcript;
     if(e.results[i].isFinal)finalChunk+=t+" "; else interim+=t;
   }
   if(finalChunk.trim())segments.push(finalChunk.trim());
   pendingWords=interim.trim();
   if(transcriptEdited)return;
   const all=heardSegments().join(" ");
   $("transcript").textContent=all||"Listening…";
   $("manualTranscript").value=all;
   // The last words often arrive just after Stop, so finish again to include the ending.
   if(!recognizing&&blobUrl)finishTranscript();
 };
 recognition.onend=()=>{
   // Keep words that were heard but never confirmed before the recognizer stopped.
   if(pendingWords){segments.push(pendingWords);pendingWords=""}
   if(recognizing){try{recognition.start()}catch{}}};
}
setupRecognition();
const heardSegments=()=>pendingWords?[...segments,pendingWords]:segments;
function finishTranscript(){
 const heard=heardSegments();
 if(heard.length&&!transcriptEdited){
   const text=activeScript?punctuateFromScript(activeScript.text,heard.join(" ")):punctuateFromPauses(heard);
   $("manualTranscript").value=text;$("transcript").textContent=text;
 }
 analyze();
}

function startPauseMonitor(){
 pauseDurations=[];silenceStart=null;hasSpoken=false;speechSamples=0;quietSamples=0;pauseCaptured=false;
 try{
   audioCtx=new (window.AudioContext||window.webkitAudioContext)();
   if(audioCtx.state==="suspended")audioCtx.resume().catch(()=>{});
   source=audioCtx.createMediaStreamSource(stream);
   analyser=audioCtx.createAnalyser();analyser.fftSize=1024;source.connect(analyser);
   const data=new Uint8Array(analyser.fftSize);
   monitorId=setInterval(()=>{
     analyser.getByteTimeDomainData(data);
     let sum=0;
     for(const x of data){const n=(x-128)/128;sum+=n*n}
     const rms=Math.sqrt(sum/data.length);
     const now=performance.now(),speaking=rms>.024;
     if(speaking){
       speechSamples++;hasSpoken=true;
       if(silenceStart!==null){
         const d=(now-silenceStart)/1000;
         if(d>=.45&&d<=4.5)pauseDurations.push(d);
         silenceStart=null;
       }
     }else{
       quietSamples++;
       if(hasSpoken&&silenceStart===null)silenceStart=now;
     }
   },100);
   pauseCaptured=true;
 }catch{}
}
function stopPauseMonitor(){
 clearInterval(monitorId);monitorId=null;
 try{source&&source.disconnect()}catch{}
 try{audioCtx&&audioCtx.close()}catch{}
 source=analyser=audioCtx=null;silenceStart=null;
}
const fmt=s=>`${Math.floor(s/60).toString().padStart(2,"0")}:${(s%60).toString().padStart(2,"0")}`;

async function startRecording(){
 if(!stream){await enableCamera();if(!stream)return}
 // Always force the visible element back to LIVE before the recorder begins.
 await showLivePreview();

 chunks=[];segments=[];pendingWords="";transcriptEdited=false;lastAnalysis=null;
 recordedMode=$("recordMode").value;$("recordMode").disabled=true;labelMode();
 $("cameraBtn").textContent=voiceOnly()?"Microphone ready":"Camera ready";
 $("manualTranscript").value="";$("transcript").textContent="Listening…";
 $("recordingState").textContent="Recording";$("previewState").textContent=voiceOnly()?"VOICE ONLY · RECORDING":"LIVE · RECORDING";
 $("newRecordingBtn").hidden=true;

 const mime=chooseMime();
 try{recorder=mime?new MediaRecorder(stream,{mimeType:mime}):new MediaRecorder(stream)}catch(e){
   $("recordMode").disabled=false;$("status").textContent="This browser could not start a recorder.";return;
 }
 recorder.ondataavailable=e=>{if(e.data&&e.data.size)chunks.push(e.data)};
 recorder.onstop=()=>{
   stopPauseMonitor();$("recordMode").disabled=false;
   const type=recorder.mimeType||(recordedMode==="voice"?"audio/webm":"video/webm");
   const blob=new Blob(chunks,{type});
   blobUrl=URL.createObjectURL(blob);
   const v=$("preview");
   v.pause();v.srcObject=null;v.src=blobUrl;v.muted=false;v.controls=true;
   $("previewState").textContent="PLAYBACK";
   $("recordingState").textContent="Recorded";
   $("downloadBtn").disabled=false;$("stopBtn").disabled=true;
   $("recordBtn").disabled=true;$("newRecordingBtn").hidden=false;
   $("newRecordingBtn").textContent="New recording";
   $("status").textContent="Recording complete. Use New recording to go again, or analyze this attempt.";
   finishTranscript();
 };
 recorder.start();startPauseMonitor();
 seconds=0;$("timer").textContent="00:00";
 timerId=setInterval(()=>{$("timer").textContent=fmt(++seconds)},1000);
 recognizing=!!recognition;if(recognition)try{recognition.start()}catch{}
 $("recordBtn").disabled=true;$("stopBtn").disabled=false;
}
$("recordBtn").onclick=startRecording;
$("stopBtn").onclick=()=>{
 if(recorder&&recorder.state!=="inactive")recorder.stop();
 clearInterval(timerId);
 recognizing=false;if(recognition)try{recognition.stop()}catch{}
};
$("downloadBtn").onclick=()=>{
 if(!blobUrl)return;
 const a=document.createElement("a");
 const mp4=(recorder?.mimeType||"").includes("mp4"),ext=mp4?(recordedMode==="voice"?"m4a":"mp4"):"webm";
 a.href=blobUrl;a.download=`articulation-${new Date().toISOString().slice(0,10)}.${ext}`;a.click();
};

async function prepareNewRecording(mode="new"){
 clearInterval(timerId);stopPauseMonitor();
 recognizing=false;if(recognition)try{recognition.stop()}catch{}
 if(recorder&&recorder.state!=="inactive")try{recorder.stop()}catch{}
 attemptNumber++;
 $("attemptLabel").textContent=`Recording ${attemptNumber}`;
 $("recordingState").textContent=mode==="retry"?"Retry ready":"New recording ready";
 seconds=0;$("timer").textContent="00:00";chunks=[];segments=[];pendingWords="";transcriptEdited=false;
 pauseCaptured=false;pauseDurations=[];speechSamples=0;quietSamples=0;recordedMode=null;labelMode();
 if(stream)$("cameraBtn").textContent=voiceOnly()?"Microphone ready":"Camera ready";
 $("manualTranscript").value="";$("transcript").textContent="Fresh recording ready. Previous saved sessions are unchanged.";
 resetAnalysisDisplay();
 if(!stream||stream.getTracks().some(t=>t.readyState==="ended"))await enableCamera(true);
 else await showLivePreview();
 $("recordBtn").disabled=!stream;$("stopBtn").disabled=true;$("newRecordingBtn").hidden=true;
 if(stream)$("status").textContent=voiceOnly()?"Microphone is ready. Start recording when ready.":"Live camera restored. Start recording when ready.";
}
$("newRecordingBtn").onclick=()=>prepareNewRecording("new");
$("retryBtn").onclick=()=>prepareNewRecording("retry");
$("repeatBtn").onclick=()=>prepareNewRecording("retry");

function resetAnalysisDisplay(){
 ["mainIdeaCount","thoughtUnitCount","wordCount","wpm","fillerCount"].forEach(id=>$(id).textContent="0");
 $("structureScore").textContent="—";$("clauseLoad").textContent="—";$("pauseState").textContent="—";$("pauseSub").textContent="Not analyzed";
 $("suggestedBreaks").textContent="Analyze a transcript to see the hierarchy.";
 $("meaningLabel").textContent="Meaning";$("meaningNote").textContent="Analyze a transcript to evaluate organization.";
 $("deliveryLabel").textContent="Delivery";$("deliveryNote").textContent="Delivery feedback only uses audio signals when capture is reliable.";
 $("clarityLabel").textContent="Clarity";$("clarityNote").textContent="The analyzer distinguishes complete thoughts from grammatical fragments.";
 $("confidenceLabel").textContent="Analysis confidence";$("confidenceNote").textContent="Confidence will reflect the evidence available for this attempt.";
 $("retryBtn").disabled=true;$("scriptResult").hidden=true;
}

function countFillers(text){
 let low=" "+text.toLowerCase()+" ",n=0;
 for(const f of fillers){
   const e=f.replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
   const m=low.match(new RegExp("\\b"+e+"\\b","g"));
   if(m)n+=m.length;
 }
 return n;
}

const continuationStart=/^(and|but|because|so|which|that|when|while|even though|even when|who|where|to|for|with|as|than)\b/i;
const weakEnding=/\b(a|an|the|to|for|with|of|and|but|because|that|which|who|when|while|even|my|your|their|his|her|our|being|feel|felt|may|can|could|would|should)$/i;

function rawUnits(text){
 let clean=text.replace(/\s+/g," ").trim();
 if(!clean)return[];
 // Strong punctuation first.
 let chunks=clean.split(/(?<=[.!?])\s+/).filter(Boolean);
 // Semantic markers as soft separators if punctuation is weak.
 let expanded=[];
 for(const c of chunks){
   let x=c.replace(/\s+(however|therefore|overall|ultimately|for example|for instance|the takeaway|what i learned|another reason|on the other hand)\s+/gi," || $1 ");
   expanded.push(...x.split(/\s*\|\|\s*/).filter(Boolean));
 }
 // Very long units can split on high-value conjunctions, but only if both sides have substance.
 let out=[];
 for(const c of expanded){
   const ws=words(c);
   if(ws.length<=24){out.push(c.trim());continue}
   const candidates=c.split(/\s+(?=(?:but|because|so|while|even though|even when)\b)/i).filter(Boolean);
   if(candidates.length>1 && candidates.every(x=>words(x).length>=6))out.push(...candidates.map(x=>x.trim()));
   else{
     for(let i=0;i<ws.length;i+=20)out.push(ws.slice(i,i+20).join(" "));
   }
 }
 return out;
}

function mergeFragments(units){
 let out=[];
 for(let u of units){
   u=u.trim(); if(!u)continue;
   const wc=words(u).length;
   if(!out.length){out.push(u);continue}
   const prev=out[out.length-1];
   const prevWords=words(prev).length;
   // Merge obvious grammatical continuations or tiny fragments.
   if(wc<7 || continuationStart.test(u) || weakEnding.test(prev) || prevWords<6){
     out[out.length-1]=prev+" "+u;
   }else out.push(u);
 }
 // second pass: if a remaining unit is suspiciously short, attach it to the nearer neighbor
 let final=[];
 for(let i=0;i<out.length;i++){
   const u=out[i],wc=words(u).length;
   if(wc<8 && final.length){final[final.length-1]+=" "+u}
   else final.push(u)
 }
 return final;
}

function thematicGroup(units){
 if(!units.length)return[];
 // Main ideas are larger groups. Heuristic target: ~18-35 words per group,
 // preserve explicit transition signals and avoid fragment-only groups.
 let groups=[],current=[];
 let currentWords=0;
 for(let i=0;i<units.length;i++){
   const u=units[i],uw=words(u).length;
   const explicit=/^(however|therefore|overall|ultimately|for example|for instance|another reason|what i learned|the takeaway)\b/i.test(u);
   if(current.length && (explicit || currentWords>=28)){
     groups.push(current);current=[];currentWords=0;
   }
   current.push(u);currentWords+=uw;
   if(currentWords>=38){groups.push(current);current=[];currentWords=0}
 }
 if(current.length)groups.push(current);
 // For short responses, avoid claiming too many "main ideas".
 if(groups.length>4 && words(units.join(" ")).length<120){
   const merged=[];
   for(let i=0;i<groups.length;i+=2)merged.push((groups[i]||[]).concat(groups[i+1]||[]));
   return merged;
 }
 return groups;
}

function structureSignals(groups,text){
 const low=text.toLowerCase();
 const direct=groups.length>=1;
 const support=groups.length>=2 || /\b(because|for example|for instance|reason|made me|taught me|result|can create)\b/.test(low);
 const takeaway=groups.length>=3 || /\b(ultimately|overall|what i learned|taught me|the takeaway|in the end|now i|made me realize)\b/.test(low);
 return {direct,support,takeaway,score:[direct,support,takeaway].filter(Boolean).length};
}

function pauseReliability(){
 const total=speechSamples+quietSamples;
 if(!pauseCaptured || total<40 || speechSamples<8)return {reliable:false,reason:"Unavailable",detail:"Insufficient audio timing data"};
 const speechRatio=speechSamples/total;
 if(speechRatio<.08 || speechRatio>.97)return {reliable:false,reason:"Unavailable",detail:"Audio boundary signal was not reliable"};
 // Zero pauses can be valid only when there is a reasonable amount of speech/quiet evidence.
 return {reliable:true,reason:String(pauseDurations.length),detail:pauseDurations.length?`Avg ${(pauseDurations.reduce((a,b)=>a+b,0)/pauseDurations.length).toFixed(1)}s`:"No ≥450ms pauses detected"};
}

function analyze(){
 const text=$("manualTranscript").value.trim();
 if(!text){$("status").textContent="Add a transcript first.";return null}
 const script=showScriptMatch(text);
 const wc=words(text).length;
 const pace=Math.round(wc/(seconds?seconds/60:Math.max(wc/130,.5)));
 const fc=countFillers(text);
 const units=mergeFragments(rawUnits(text));
 const groups=thematicGroup(units);
 const signals=structureSignals(groups,text);
 const avgUnit=units.length?Math.round(units.reduce((a,u)=>a+words(u).length,0)/units.length):wc;
 const pr=pauseReliability();
 const avgPause=pr.reliable&&pauseDurations.length?pauseDurations.reduce((a,b)=>a+b,0)/pauseDurations.length:null;

 $("mainIdeaCount").textContent=groups.length;
 $("thoughtUnitCount").textContent=units.length;
 $("structureScore").textContent=`${signals.score}/3`;
 $("clauseLoad").textContent=avgUnit||"—";
 $("wordCount").textContent=wc;$("wpm").textContent=pace;$("fillerCount").textContent=fc;
 $("pauseState").textContent=pr.reason;$("pauseSub").textContent=pr.detail;

 if(signals.score===3){
   $("meaningLabel").textContent="Meaning: organized";
   $("meaningNote").textContent=`${groups.length} main idea${groups.length===1?"":"s"} supported by ${units.length} thought unit${units.length===1?"":"s"}. Organization signals are present.`;
 }else if(signals.score===2){
   $("meaningLabel").textContent="Meaning: mostly organized";
   $("meaningNote").textContent="The response has a point and support, but the takeaway could be made more explicit.";
 }else{
   $("meaningLabel").textContent="Meaning: weak progression";
   $("meaningNote").textContent="State the point first, then add one reason/example and a takeaway.";
 }

 if(!pr.reliable){
   $("deliveryLabel").textContent=`Delivery: ${pace} WPM`;
   $("deliveryNote").textContent="Pause timing was unavailable, so the app will not infer long gaps or hesitation from WPM alone.";
 }else if(pauseDurations.length && avgPause>1.5){
   $("deliveryLabel").textContent="Delivery: long transitions";
   $("deliveryNote").textContent=`${pace} WPM overall; reliable pause data found ${pauseDurations.length} pauses averaging ${avgPause.toFixed(1)}s.`;
 }else{
   $("deliveryLabel").textContent="Delivery: measured";
   $("deliveryNote").textContent=`${pace} WPM overall. Pause data was captured reliably; use it as one delivery signal, not a structure score.`;
 }

 if(avgUnit>22){
   $("clarityLabel").textContent="Clarity: clause-heavy";
   $("clarityNote").textContent=`Supporting thought units average about ${avgUnit} words. Finish one thought before adding another clause.`;
 }else if(units.length>1){
   $("clarityLabel").textContent="Clarity: segmented";
   $("clarityNote").textContent="The analyzer found complete supporting thoughts rather than treating every short fragment as a separate idea.";
 }else{
   $("clarityLabel").textContent="Clarity: continuous";
   $("clarityNote").textContent="The response reads as one extended unit. Add one deliberate conceptual boundary.";
 }

 const semanticConfidence=text.length>25 && units.length>=1 ? "High" : "Moderate";
 const deliveryConfidence=pr.reliable?"High":"Low";
 $("confidenceLabel").textContent=`Analysis confidence: meaning ${semanticConfidence.toLowerCase()}, delivery ${deliveryConfidence.toLowerCase()}`;
 $("confidenceNote").textContent=pr.reliable
   ?"Meaning and audio-boundary evidence were both available."
   :"Semantic organization is available, but delivery coaching is intentionally limited because pause capture was unreliable.";

 $("suggestedBreaks").innerHTML=groups.map((g,i)=>`
   <div class="main-idea">
     <strong>Main idea ${i+1}</strong>
     ${g.map((u,j)=>`<div class="unit"><small>Supporting thought ${j+1}</small>${esc(u)}</div>`).join("")}
   </div>`).join("");

 let title,target;
 if(signals.score<3){
   title="Make the takeaway explicit.";
   target="Keep the point and support, then finish with one sentence stating what changed, mattered, or was learned.";
 }else if(avgUnit>22){
   title="Reduce clause stacking.";
   target="Keep the same main ideas, but complete one supporting thought before starting the next.";
 }else if(pr.reliable && pauseDurations.length && avgPause>1.5){
   title="Keep the structure; shorten transition pauses.";
   target=`Preserve the ${groups.length}-idea organization while making transitions quicker.`;
 }else{
   title="Preserve the organization and increase natural flow.";
   target=`Keep the same ${groups.length} main idea${groups.length===1?"":"s"} while making the delivery feel conversational.`;
 }
 $("targetTitle").textContent=title;$("targetText").textContent=target;$("nextFocus").value=title;
 $("retryBtn").disabled=false;

 lastAnalysis={wc,pace,fc,units,groups,signals,avgUnit,pauseReliable:pr.reliable,pauseCount:pr.reliable?pauseDurations.length:null,avgPause,target,script};
 return lastAnalysis;
}
$("analyzeBtn").onclick=analyze;
$("manualTranscript").oninput=()=>{transcriptEdited=true;$("transcript").textContent=$("manualTranscript").value||"Transcript will appear here."};

["clarity","pacing","confidence","structure"].forEach(id=>$(id).oninput=()=>$(id+"Val").textContent=$(id).value);
function scores(){return{clarity:+$("clarity").value,pacing:+$("pacing").value,confidence:+$("confidence").value,structure:+$("structure").value}}

$("saveSessionBtn").onclick=()=>{
 const a=analyze()||{wc:0,pace:0,fc:0,units:[],groups:[],signals:{score:0},avgUnit:0,pauseReliable:false,pauseCount:null,avgPause:null,target:""};
 const scriptInfo=activeScript&&a.script?{
   scriptId:activeScript.id,scriptName:activeScript.name,
   scriptRun:sessions.filter(s=>s.scriptId===activeScript.id).length+1,
   scriptMatch:a.script.percent,scriptSkipped:a.script.skipped,scriptAdded:a.script.added,scriptChanged:a.script.changed
 }:{};
 sessions.push({
   ...scriptInfo,
   id:Date.now(),created:new Date().toISOString(),goal:$("goal").options[$("goal").selectedIndex].text,
   prompt:$("promptText").textContent,scores:scores(),notes:$("notes").value.trim(),next:$("nextFocus").value.trim(),
   duration:seconds,targetSeconds:+$("duration").value,recordMode:recordedMode,wordCount:a.wc,wpm:a.pace,fillers:a.fc,
   ideaCount:a.groups.length,mainIdeaCount:a.groups.length,thoughtUnitCount:a.units.length,
   autoStructure:a.signals.score,avgUnit:a.avgUnit,pauseReliable:a.pauseReliable,pauseCount:a.pauseCount,avgPause:a.avgPause,
   coachTarget:a.target,transcript:$("manualTranscript").value.trim(),stage:"2.5"
 });
 persist();render();$("status").textContent="Session saved locally on this device.";
};

$("exportBtn").onclick=()=>{
 const now=new Date(),day=[now.getFullYear(),now.getMonth()+1,now.getDate()].map(n=>String(n).padStart(2,"0")).join("-");
 const data={app:"Articulation Lab",exportVersion:1,exportedAt:now.toISOString(),sessionCount:sessions.length,sessions,scripts};
 const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:"application/json"}));
 const a=document.createElement("a");a.href=url;a.download=`articulation-sessions-${day}.json`;
 document.body.appendChild(a);a.click();a.remove();
 setTimeout(()=>URL.revokeObjectURL(url),10000);
 $("exportStatus").textContent=`Exported ${sessions.length} session${sessions.length===1?"":"s"} to ${a.download}.`;
};

const NUMERIC=["duration","targetSeconds","wordCount","wpm","fillers","ideaCount","mainIdeaCount","thoughtUnitCount","autoStructure","avgUnit","pauseCount","avgPause","scriptId","scriptRun","scriptMatch","scriptSkipped","scriptAdded","scriptChanged"];
function cleanSession(s){
 if(!s||!Number.isFinite(s.id)||!s.scores||isNaN(Date.parse(s.created)))return null;
 if(!["clarity","pacing","confidence","structure"].every(k=>Number.isFinite(s.scores[k])))return null;
 const c={...s};
 NUMERIC.forEach(k=>{if(c[k]!=null&&!Number.isFinite(c[k]))delete c[k]});
 return c;
}
$("importBtn").onclick=()=>$("importFile").click();
$("importFile").onchange=async()=>{
 const file=$("importFile").files[0];if(!file)return;
 try{
   const data=JSON.parse(await file.text());
   if(!Array.isArray(data.sessions))throw new Error("not an export");
   const have=new Set(sessions.map(s=>s.id)),valid=data.sessions.map(cleanSession).filter(Boolean);
   const fresh=valid.filter(s=>!have.has(s.id)&&have.add(s.id));
   const names=new Set(scripts.map(s=>s.id));
   const newScripts=(Array.isArray(data.scripts)?data.scripts:[]).filter(s=>s&&Number.isFinite(s.id)&&typeof s.name==="string"&&typeof s.text==="string"&&!names.has(s.id));
   sessions=[...sessions,...fresh].sort((a,b)=>a.id-b.id);scripts=[...scripts,...newScripts];
   persist();persistScripts();renderScripts($("scriptSelect").value);render();
   const skipped=data.sessions.length-valid.length;
   $("exportStatus").textContent=`Imported ${fresh.length} new session${fresh.length===1?"":"s"} and ${newScripts.length} script${newScripts.length===1?"":"s"}. ${valid.length-fresh.length} already here.${skipped?` ${skipped} could not be read.`:""}`;
 }catch{
   $("exportStatus").textContent="That file could not be imported. Choose a file made by Export sessions. Nothing was changed.";
 }
 $("importFile").value="";
};

function render(){
 $("exportBtn").disabled=!sessions.length;
 $("sessionCount").textContent=`${sessions.length} saved session${sessions.length===1?"":"s"}`;
 const list=$("sessionList");list.innerHTML="";
 [...sessions].reverse().forEach((s,r)=>{
   const i=sessions.length-r,d=document.createElement("div");d.className="session";
   const ideas=s.mainIdeaCount??s.ideaCount;
   const units=s.thoughtUnitCount;
   d.innerHTML=`<b>Session ${i} · ${esc(s.goal)}</b><br>
   <small>${new Date(s.created).toLocaleDateString()} · Avg ${avg(s.scores)}/10 · ${s.wpm||0} WPM · ${s.fillers||0} fillers${ideas!=null?` · ${ideas} main ideas`:""}${units!=null?` · ${units} thought units`:""}</small>
   ${s.targetSeconds?`<p><small>${fmt(s.duration||0)} of ${fmt(s.targetSeconds)} target${s.recordMode?` · ${s.recordMode==="voice"?"voice only":"on camera"}`:""}</small></p>`:""}
   ${s.scriptName?`<p><small><b>${esc(s.scriptName)}</b> · run ${s.scriptRun} · ${s.scriptMatch}% script match</small></p>`:""}
   ${s.coachTarget?`<p><small><b>Coach target:</b> ${esc(s.coachTarget)}</small></p>`:""}`;
   list.appendChild(d);
 });
 const av=sessions.map(s=>+avg(s.scores));
 $("bestAvg").textContent=av.length?Math.max(...av).toFixed(1):"—";
 const wp=sessions.map(s=>s.wpm||0).filter(Boolean);
 $("avgWpm").textContent=wp.length?Math.round(wp.reduce((a,b)=>a+b,0)/wp.length):"—";
 $("avgFillers").textContent=sessions.length?(sessions.reduce((a,s)=>a+(s.fillers||0),0)/sessions.length).toFixed(1):"—";
 $("practiceTime").textContent=sessions.length?(sessions.reduce((a,s)=>a+(s.duration||0),0)/60).toFixed(1):"—";
 ["compareA","compareB"].forEach(id=>{
   const sel=$(id),cur=sel.value;sel.innerHTML='<option value="">Choose session</option>';
   sessions.forEach((s,i)=>{const o=document.createElement("option");o.value=s.id;o.textContent=`Session ${i+1}`;sel.appendChild(o)});
   sel.value=cur;
 });
 compare();
}
function compare(){
 const a=sessions.find(s=>String(s.id)===$("compareA").value),b=sessions.find(s=>String(s.id)===$("compareB").value),box=$("compareBox");
 if(!a||!b){box.innerHTML="";return}
 let rows=["clarity","pacing","confidence","structure"].map(k=>{
   const d=b.scores[k]-a.scores[k];
   return `<div class="r"><span>${k}: ${a.scores[k]}</span><span>${d>=0?"+":""}${d}</span><span>${b.scores[k]}</span></div>`;
 }).join("");
 const ai=a.mainIdeaCount??a.ideaCount??0,bi=b.mainIdeaCount??b.ideaCount??0;
 const iu=(b.thoughtUnitCount??0)-(a.thoughtUnitCount??0);
 rows+=`<div class="r"><span>WPM: ${a.wpm||0}</span><span>${(b.wpm||0)-(a.wpm||0)>=0?"+":""}${(b.wpm||0)-(a.wpm||0)}</span><span>${b.wpm||0}</span></div>`;
 rows+=`<div class="r"><span>Main ideas: ${ai}</span><span>${bi-ai>=0?"+":""}${bi-ai}</span><span>${bi}</span></div>`;
 if(a.thoughtUnitCount!=null||b.thoughtUnitCount!=null)rows+=`<div class="r"><span>Thought units: ${a.thoughtUnitCount??"—"}</span><span>${iu>=0?"+":""}${iu}</span><span>${b.thoughtUnitCount??"—"}</span></div>`;
 box.innerHTML=rows;
}
$("compareA").onchange=compare;$("compareB").onchange=compare;

document.querySelectorAll(".mobile-nav button").forEach(b=>b.onclick=()=>document.getElementById(b.dataset.jump)?.scrollIntoView({behavior:"smooth",block:"start"}));

if("serviceWorker"in navigator)window.addEventListener("load",()=>navigator.serviceWorker.register("./sw.js").catch(()=>{}));
window.addEventListener("beforeunload",()=>{stopPauseMonitor();if(stream)stream.getTracks().forEach(t=>t.stop());if(blobUrl)URL.revokeObjectURL(blobUrl)});
renderScripts();
render();
})();
