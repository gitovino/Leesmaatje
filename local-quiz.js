// The dedicated worker downloads the runtime/model. It does not upload audio or text.
const SAMPLE_RATE = 16000;
const WINDOW_FRAMES = SAMPLE_RATE * 24;
const runtimeUrl = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.7.2/dist/transformers.min.js';
const labels = ['Begin', 'Midden', 'Einde'];
const clean = s => s.toLocaleLowerCase('nl').normalize('NFC').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const token = /\p{L}+(?:[’'’-]\p{L}+)*/gu;
const words = s => s.match(token) || [];
const stop = new Set('waren wordt worden hebben heeft hadden omdat terwijl daarna voordat boven onder achter tussen maar deze ieder onder hun eigen willen wilde zonder tegen kunnen konden moest moeten beetje zoiets iemand niemand alles niets altijd nooit andere ander zichzelf zullen zouden'.split(' '));
function windowsFor(frames) {
  const jobs = [];
  for (let section = 0; section < 3; section++) {
    const start = Math.floor(frames * section / 3), end = Math.floor(frames * (section+1) / 3);
    // Equal-sized windows avoid tiny leftover windows; each sample belongs to exactly one window.
    const count = Math.ceil((end-start)/WINDOW_FRAMES);
    for (let i=0; i<count; i++) jobs.push({section, start:start+Math.floor((end-start)*i/count), end:start+Math.floor((end-start)*(i+1)/count)});
  }
  return jobs;
}
function makeQuestions(transcripts) {
  const groups = transcripts.map(parts => {
    const sentences = parts.flatMap(part => part.match(/[^.!?…]+[.!?…]+/g) || [])
      .map(s => s.trim().replace(/\s+/g,' ')).filter(s => s.length <= 135 && words(s).length >= 5);
    return [...new Map(sentences.map(s=>[clean(s),s])).values()];
  });
  const allWords = [...new Map(groups.flatMap(g=>g.flatMap(words)).filter(w=>w.length>=5 && !stop.has(clean(w))).map(w=>[clean(w),w])).values()];
  const occurrences = new Map();
  for (const group of groups) for (const line of group) occurrences.set(clean(line), (occurrences.get(clean(line)) || 0) + 1);
  const form = (label, question, right, wrong, hint) => {
    const options = [...wrong]; const correctIndex = Math.floor(Math.random()*3); options.splice(correctIndex,0,right);
    return { label, question, options, correctIndex, hint };
  };
  const anchors = [];
  const detail = groups.map((group,i) => {
    const lines = group.filter(line=>occurrences.get(clean(line))===1);
    // Prefer a complete sentence near the middle of the usable lines in each section.
    const ordered = [...lines.slice(Math.floor(lines.length/2)),...lines.slice(0,Math.floor(lines.length/2))];
    const choices = ordered.map(line=>{
      const terms = [...line.matchAll(token)];
      const target = terms.find(t=>t.index>0 && t[0].length>=5 && !stop.has(clean(t[0])) && terms.filter(x=>clean(x[0])===clean(t[0])).length===1);
      if (!target) return null;
      const wrong = allWords.filter(w=>!terms.some(t=>clean(t[0])===clean(w)) && Math.abs(w.length-target[0].length)<=5);
      return wrong.length>=2 ? {line,target,wrong} : null;
    }).filter(Boolean);
    if (!choices.length) throw Error(`unclear_${i}`);
    const {line,target,wrong} = choices[0];
    anchors.push(choices[1]?.line || line);
    const blank = line.slice(0,target.index)+'…'+line.slice(target.index+target[0].length);
    return form(labels[i], `Welk woord stond hier? ‘${blank}’`, target[0], wrong.slice(0,2), `Zoek deze zin in het ${i===0?'begin':i===1?'midden':'laatste deel'} van wat je las. Lees ook de woorden rond de lege plek.`);
  });
  const sequence = order => order.map(i=>`${'ABC'[i]}`).join(' → ');
  // The text is displayed shuffled: A=end, B=start, C=middle.
  detail.push({...form('Het hele stukje', 'In welke volgorde kwamen deze drie zinnen in je boek?', sequence([1,2,0]), [sequence([1,0,2]), sequence([2,0,1])], 'Zoek de drie zinnen in je boek. Welke las je eerst? Welke kwam daarna?'), excerpts:[anchors[2],anchors[0],anchors[1]]});
  return detail;
}
self.onmessage = async ({data}) => {
  try {
    const pcm = data?.pcm;
    if (!(pcm instanceof Float32Array) || pcm.length < SAMPLE_RATE * 25) throw Error('too_short');
    const jobs = windowsFor(pcm.length);
    const opening = await import(runtimeUrl);
    const {env,pipeline} = opening;
    env.allowLocalModels = false;
    env.useBrowserCache = typeof caches !== 'undefined';
    env.backends.onnx.wasm.numThreads = 1;
    env.backends.onnx.wasm.proxy = false;
    const recognizer = await pipeline('automatic-speech-recognition', 'onnx-community/whisper-base', {device:'wasm',dtype:'q8'});
    const transcripts = [[],[],[]];
    for (const [i, job] of jobs.entries()) {
      self.postMessage({type:'progress',done:i,total:jobs.length});
      const audio = pcm.subarray(job.start,job.end);
      let energy = 0;
      for (let j=0; j<audio.length; j+=4) energy += audio[j]**2;
      if (Math.sqrt(energy/Math.ceil(audio.length/4)) < .001) throw Error(`unclear_${job.section}`);
      const result = await recognizer(audio,{language:'dutch',task:'transcribe',max_new_tokens:220});
      const text = typeof result?.text === 'string' ? result.text.trim() : '';
      if (new Set(words(clean(text))).size < Math.max(3, Math.floor(audio.length/SAMPLE_RATE/4))) throw Error(`unclear_${job.section}`);
      transcripts[job.section].push(text);
    }
    self.postMessage({type:'done',questions:makeQuestions(transcripts)});
  } catch (error) {
    const code = error?.message;
    self.postMessage({type:'error',code:['too_short','unclear_0','unclear_1','unclear_2'].includes(code)?code:'model_unavailable'});
  }
};
