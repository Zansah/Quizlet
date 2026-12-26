const fs=require('fs'),vm=require('vm'),assert=require('node:assert/strict');
const html=fs.readFileSync(require('node:path').join(__dirname,'..','index.html'),'utf8');
const scripts=[...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map(m=>m[1]);
const storage=new Map();let failWrites=false;
const utterances=[];let voices=[{lang:'en-US',name:'English US',localService:true},{lang:'fr-FR',name:'French France',localService:true},{lang:'fr-CA',name:'French Canada'}];
const elements=new Map();
const makeClass=()=>{const data=new Set();return {add(...xs){xs.forEach(x=>data.add(x))},remove(...xs){xs.forEach(x=>data.delete(x))},toggle(x,force){if(force??!data.has(x))data.add(x);else data.delete(x)},contains(x){return data.has(x)}}};
function element(tag='div'){
 const events={};const e={tagName:tag.toUpperCase(),classList:makeClass(),style:{},dataset:{},children:[],textContent:'',value:'',checked:false,disabled:false,attributes:{},addEventListener(name,cb){(events[name]||=[]).push(cb)},click(){if(this.disabled)return;const event={target:this,preventDefault(){},stopPropagation(){this.stopped=true}};for(const cb of events.click||[])cb(event);if(this.onclick)this.onclick(event);return event},append(...cs){this.children.push(...cs)},appendChild(c){this.children.push(c);return c},replaceChildren(...cs){this.children=cs},setAttribute(k,v){this.attributes[k]=String(v)},removeAttribute(k){delete this.attributes[k]},querySelectorAll(sel){const match=x=>sel==='button'?x.tagName==='BUTTON':sel.startsWith('.')?x.classList.contains(sel.slice(1)):false;return this.children.flatMap(x=>[...(match(x)?[x]:[]),...x.querySelectorAll(sel)])},querySelector(sel){return this.querySelectorAll(sel)[0]||null},focus(){},scrollIntoView(){}};
 Object.defineProperty(e,'className',{get(){return this._className||''},set(v){this._className=v;this.classList=makeClass();this.classList.add(...String(v).split(/\s+/).filter(Boolean))}});
 Object.defineProperty(e,'innerHTML',{get(){return this._html||''},set(s){this._html=s;this.children=[];if(this.tagName==='FORM'&&s.includes('learn-written')){const a=element('textarea'),b=element('button');elements.set('learn-written',a);this.children=[a,b];this.querySelector=sel=>sel==='textarea'?a:sel==='button'?b:null}}});
 return e;
}
for(const id of [...html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]))elements.set(id,element());
let rawRows=[];
const context=vm.createContext({console,Date,Math,JSON,Map,Set,Object,Array,confirm:()=>true,localStorage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>{if(failWrites)throw new Error('QuotaExceededError');storage.set(k,String(v))},removeItem:k=>storage.delete(k)},document:{documentElement:{dataset:{}},getElementById:id=>elements.get(id)||null,createElement:element,querySelectorAll:sel=>{if(sel==='#card-rows .card-row')return rawRows;const m=sel.match(/^#([\w-]+) (\.[\w-]+)$/);return m?(elements.get(m[1])?.querySelectorAll(m[2])||[]):[]},addEventListener(){},querySelector(){return null}},navigator:{},location:{protocol:'file:'},window:{speechSynthesis:{getVoices:()=>voices,cancel(){},speak:u=>utterances.push(u),addEventListener(){}},SpeechSynthesisUtterance:class{constructor(text){this.text=text}}},setTimeout,clearTimeout,setInterval,clearInterval});
for(const code of scripts)vm.runInContext(code,context);
function run(code){return vm.runInContext(code,context)}
run(`DB.init(); App._updateStreak=()=>{}; App.navigate=()=>{}; Toast.show=()=>{}; Studio.open=()=>{}; 
const testSet=DB.Sets.create('Test French','Language','',[{term:'Bonjour',definition:'Hello'},{term:'Salut',definition:'Hello'},{term:'Merci',definition:'Thank you'},{term:'Au revoir',definition:'Goodbye'}]);
App.activeSetId=testSet.id; LearnPage.init(); LearnPage.start(null,{direction:'term',mode:'mixed',scope:'all',forgiving:false});`);
assert.equal(run('LearnPage.state.queue.length'),4);
assert.equal(run('LearnPage.mastered'),0);
const firstOption=elements.get('learn-options').querySelectorAll('.quiz-option').find(b=>b.dataset.answer!==run('LearnPage.state.question.answer'));
assert.ok(firstOption);firstOption.click();
assert.equal(run('LearnPage.state.wrong'),1);
assert.ok(elements.get('learn-options').querySelectorAll('.quiz-option').every(b=>b.disabled));
assert.ok(elements.get('learn-options').querySelectorAll('.speech-button').every(b=>!b.disabled));
assert.equal(elements.get('learn-next-btn').classList.contains('hidden'),false);
run('LearnPage.answer(LearnPage.state.question.answer)');
assert.equal(run('LearnPage.state.correct'),0);
const before=run('LearnPage.state.question.answer');
run('LearnPage.init()');
assert.equal(run('LearnPage.state.question.answer'),before);assert.equal(run('LearnPage.state.wrong'),1);assert.equal(run('LearnPage.state.feedback.ok'),false);
run('LearnPage.next()');
let guard=0;
while(run('LearnPage.state.phase')!=='done'&&guard++<30){
 if(run('LearnPage.state.phase')==='round'){assert.ok(run('LearnPage.mastered')<4);run('LearnPage.nextRound()');continue}
 assert.ok(run('LearnPage.state.queue.length')<=4);
 if(run('LearnPage.state.question.type')==='choice'){
  assert.equal(run('new Set(LearnPage.state.question.options.map(x=>LearnPage.key(x))).size===LearnPage.state.question.options.length'),true);
  assert.equal(run('LearnPage.state.question.options.filter(x=>LearnPage.state.question.valid.some(y=>LearnPage.key(x)===LearnPage.key(y))).length'),1);
 }
 const old=run('LearnPage.mastered');run('LearnPage.answer(LearnPage.state.question.answer)');assert.ok(run('LearnPage.mastered')>=old);
 run('LearnPage.next()');
}
assert.ok(guard<30);assert.equal(run('LearnPage.mastered'),4);assert.equal(run('LearnPage.state.wrong'),1);
assert.equal(run('JSON.parse(localStorage.getItem("quizly_sessions")).filter(x=>x.mode==="learn").length'),1);
assert.equal(run('localStorage.getItem(LearnPage.storageKey())'),null);
run('LearnPage.retry()');assert.equal(run('LearnPage.state.ids.length'),1);
// One-card fallback; accent sensitivity; early finish.
run(`const one=DB.Sets.create('Accent','Language','',[{term:'été',definition:'summer'}]);App.activeSetId=one.id;LearnPage.init();LearnPage.start(null,{direction:'term',mode:'choice',scope:'all',forgiving:false});`);
assert.equal(run('LearnPage.state.question.type'),'written');run('LearnPage.answer("ete")');assert.equal(run('LearnPage.state.wrong'),1);run('LearnPage.next()');assert.equal(run('LearnPage.state.phase'),'round');run('LearnPage.finish()');assert.equal(run('LearnPage.state.phase'),'done');assert.equal(run('LearnPage.mastered'),0);
run('LearnPage.start(null,{direction:"term",mode:"written",scope:"all",forgiving:true});LearnPage.answer("ete");LearnPage.next()');assert.equal(run('LearnPage.mastered'),1);
run('LearnPage.start(null,{direction:"definition",mode:"written",scope:"all",forgiving:false})');assert.equal(run('LearnPage.state.question.prompt'),'été');run('LearnPage.answer("summer");LearnPage.next()');assert.equal(run('LearnPage.mastered'),1);
assert.equal(run('LearnPage.cardsFor("starred").length'),0);run('localStorage.setItem("quizly_stars",JSON.stringify({[one.cards[0].id]:true}))');assert.equal(run('LearnPage.cardsFor("starred").length'),1);
assert.equal(run('LearnPage.cardsFor("due").length'),0);
run('const codeSet=DB.Sets.create("Code","Computer Science","",[{term:"git status",definition:"show status"}]); App.activeSetId=codeSet.id;LearnPage.init();LearnPage.start(null,{direction:"term",mode:"written",scope:"all",forgiving:true});LearnPage.answer("git Status")');
assert.equal(run('LearnPage.state.wrong'),1);
// Revision invalidation after edit.
run('DB.Sets.update(codeSet.id,"Changed",codeSet.subject,"",codeSet.cards);LearnPage.init()');assert.equal(run('LearnPage.state'),null);
// Audit actual row analysis against exact, formatting, same term, same def, incomplete, blanks and library.
function row(t,d,id){let a=element('textarea'),b=element('textarea'),badge=element(),label=element();a.value=t;b.value=d;const r={dataset:id?{cardId:id}:{},querySelector:sel=>sel==='.editor-row-flags'?badge:sel==='.card-row-num'?label:sel.includes('term')?a:b,classList:makeClass(),scrollIntoView(){},remove(){rawRows=rawRows.filter(x=>x!==r)}};return r}
rawRows=[row('Bonjour','Hello'),row('Bonjour','Hello'),row('BONJOUR',' Hello '),row('Bonjour','Good morning'),row('Salut','Hello'),row('Incomplete',''),row('',''),row('été','summer'),row('ete','summer')];
run('EditorAudit.checkLibrary=true;CreatePage._editId=null;globalThis.audit=EditorAudit.analyze()');
assert.equal(run('audit.exactRemove.length'),1);
assert.equal(run('audit.complete.length'),7);
assert.equal(run('audit.incomplete.length'),1);
for(const kind of ['exact','possible','term','definition','library'])assert.ok(run('audit.groups.some(g=>g.kind==='+JSON.stringify(kind)+')'),kind);
assert.ok(!run('audit.exactRemove.some(x=>x.term==="ete")'));
const id=run('testSet.id');run('CreatePage._editId=testSet.id;globalThis.audit=EditorAudit.analyze()');
assert.equal(run('audit.groups.some(g=>g.kind==="library"&&g.detail==="Test French")'),false);
rawRows=[];run('globalThis.audit=EditorAudit.analyze()');assert.equal(run('audit.flagged.length'),0);
run('globalThis.parsed=ImportModal.parse("Bonjour\\tHello\\nBonjour\\tHello\\nSalut\\tHi","\\t","\\n")');
assert.equal(run('parsed.cards.length'),3);assert.equal(run('parsed.cards[0].term'),run('parsed.cards[1].term'));assert.equal(run('parsed.skipped'),0);
rawRows=[row('Bonjour','Hello'),row('Bonjour','Hello'),row('Salut','Hi')];run('globalThis.audit=EditorAudit.analyze()');assert.equal(run('audit.exactRemove.length'),1);
// Exercise the real scan, removal and save controllers (DOM adapter, not a browser).
for(const id of ['editor-audit-status','editor-review-btn','editor-audit-panel','editor-remove-exact','editor-audit-list','v4-draft-status'])elements.set(id,element());
run('App.currentPage="create";Studio.open=id=>{App.activeSetId=id;App.currentPage="detail"};CreatePage._editId=null;document.getElementById("edit-set-id").value="";document.getElementById("new-set-title").value="Audit save test";document.getElementById("new-set-subject").value="Language"');
rawRows=[row('Bonjour','Hello'),row('Bonjour','Hello'),row('Salut','Hi'),row('unfinished','')];
run('EditorAudit.scan()');assert.equal(run('EditorAudit.result.exactRemove.length'),1);assert.equal(run('EditorAudit.result.incomplete.length'),1);
const startCount=run('DB.Sets.count()');run('CreatePage.save()');assert.equal(run('DB.Sets.count()'),startCount);
rawRows.pop();run('EditorAudit.scan()');
context.confirm=()=>false;run('CreatePage.save()');assert.equal(run('DB.Sets.count()'),startCount);run('EditorAudit.removeExact()');assert.equal(rawRows.length,3);
context.confirm=()=>true;run('EditorAudit.removeExact()');assert.equal(rawRows.length,2);assert.equal(run('EditorAudit.result.exactRemove.length'),0);
run('CreatePage.save()');assert.equal(run('DB.Sets.count()'),startCount+1);assert.equal(run('DB.Sets.get(App.activeSetId).cards.length'),2);
// A rejected localStorage write used to throw in the second spaced-repetition write.
// Exercise native answer handlers rather than directly calling grading methods.
run('App.activeSetId=testSet.id;LearnPage.init();LearnPage.start(null,{direction:"term",mode:"choice",scope:"all",forgiving:false})');
failWrites=true;
let currentAnswer=run('LearnPage.state.question.answer');
let clicked=elements.get('learn-options').querySelectorAll('.quiz-option').find(b=>b.dataset.answer===currentAnswer);
assert.ok(clicked);clicked.click();
assert.equal(run('LearnPage.state.correct'),1);
assert.equal(run('LearnPage.state.feedback.ok'),true);
assert.equal(elements.get('storage-warning').classList.contains('hidden'),false);
assert.ok(run('DB.Progress.forSet(testSet.id).cards[LearnPage.card.id].correct')>=1);
assert.ok(run('!!DB.exportData().quizly_progress'));
assert.equal(elements.get('learn-next-btn').classList.contains('hidden'),false);
LearnPageResume();
function LearnPageResume(){run('LearnPage.init()');assert.equal(run('LearnPage.state.feedback.ok'),true);}
run('LearnPage.next()');assert.equal(run('LearnPage.state.index'),1);
// Verify the Quiz's rendered answer button works under the same storage failure.
run('QuizPage.init()');
let quizButtons=elements.get('quiz-options').querySelectorAll('.quiz-option');
assert.ok(quizButtons.length>=2);
quizButtons[0].click();
assert.notEqual(run('QuizPage._answers[0]'),null);
assert.equal(elements.get('quiz-feedback').classList.contains('hidden'),false);
// Mode-specific answer paths hold up under the same blocked write.
run('MatchPage.init()');
const tileButtons=elements.get('match-grid').querySelectorAll('button');
assert.ok(tileButtons.length>=4);assert.equal(tileButtons[0].tagName,'BUTTON');
tileButtons[0].click();assert.equal(run('MatchPage._selected.id'),tileButtons[0].dataset.id);
const pair=tileButtons.find(b=>b.dataset.id===tileButtons[0].dataset.pairid);assert.ok(pair);
pair.click();assert.equal(run('MatchPage._matched'),1);run('MatchPage.stop()');
run('SpeedPage.init();SpeedPage.start()');
const speedButton=elements.get('speed-options').querySelectorAll('.quiz-option')[0];assert.ok(speedButton);
speedButton.click();assert.equal(run('SpeedPage._total'),1);assert.equal(speedButton.disabled,true);
speedButton.click();assert.equal(run('SpeedPage._total'),1);run('SpeedPage.stop()');
run('LessonPage._set=testSet;LessonPage._ex={type:"mc_def2term",state:"ask",card:testSet.cards[0]};LessonPage._sel=null;globalThis.lessonOptions=LessonPage._optionList(["Bonjour","Merci"])');
const lessonChoice=run('lessonOptions').querySelectorAll('button')[0];lessonChoice.click();
assert.equal(run('LessonPage._sel'),'Bonjour');assert.equal(elements.get('ls-check').disabled,false);
run('WritePage.init()');elements.get('write-input').value=run('WritePage._card.term');run('WritePage.submit()');
assert.equal(run('WritePage._state'),'right');assert.equal(elements.get('write-next').classList.contains('hidden'),false);
run('TFPage.init();TFPage.answer(TFPage._isTrue);TFPage.stop()');assert.equal(run('TFPage._state'),'right');

// Failed storage should not affect later recognition or malformed intervals.
failWrites=false;
run('DB.Progress._save(testSet.id,{cards:{[testSet.cards[0].id]:{correct:"2",incorrect:0,interval:"invalid"}},sessionAccuracy:[]});DB.Progress.recordCard(testSet.id,testSet.cards[0].id,true)');
assert.equal(run('DB.Progress.forSet(testSet.id).cards[testSet.cards[0].id].correct'),3);
assert.equal(run('DB.Progress.forSet(testSet.id).cards[testSet.cards[0].id].interval'),1);
// Verify matching voice choice, reversal, explicit override, sequential playback,
// and importantly that the speaker is not an answer-selection control.
assert.equal(run('CardAudio.language(testSet,"term","Bonjour")'),'fr-FR');
assert.equal(run('CardAudio.language(testSet,"definition","Hello")'),'en-US');
assert.equal(run('CardAudio.parts("Comment allez-vous? (formal)","term",testSet)[0].tag'),'fr-FR');
assert.equal(run('CardAudio.parts("Comment allez-vous? (formal)","term",testSet)[1].tag'),'en-US');

run('const reverseSet=DB.Sets.create("French reversed","Language","",[{term:"Hello",definition:"Bonjour"},{term:"Thank you",definition:"Merci"}])');
assert.equal(run('CardAudio.language(reverseSet,"term","Hello")'),'en-US');
assert.equal(run('CardAudio.language(reverseSet,"definition","Bonjour")'),'fr-FR');
run('CardAudio.both(testSet.cards[0],testSet)');
assert.equal(utterances.at(-1).lang,'fr-FR');assert.equal(utterances.at(-1).text,'Bonjour');
utterances.at(-1).onend();assert.equal(utterances.at(-1).lang,'en-US');assert.equal(utterances.at(-1).text,'Hello');
run('App.activeSetId=testSet.id;LearnPage.init();LearnPage.start(null,{direction:"definition",mode:"choice",scope:"all",forgiving:false})');
const speaker=elements.get('learn-options').querySelectorAll('.speech-button')[0];
assert.ok(speaker);
const scoreBefore=run('LearnPage.state.correct+LearnPage.state.wrong');
const clickEvent=speaker.click();
assert.equal(clickEvent.stopped,true);
assert.equal(utterances.at(-1).lang,'en-US');
assert.equal(run('LearnPage.state.correct+LearnPage.state.wrong'),scoreBefore);
run('DB.setValue("quizly_speech_languages",{[testSet.id]:{term:"en-US",definition:"fr-FR"}})');
assert.equal(run('CardAudio.language(testSet,"term","Bonjour")'),'en-US');
const countUtterances=utterances.length;voices=[{lang:'en-US',name:'English US'}];
run('Speech.speak("Bonjour","fr-FR")');assert.equal(utterances.length,countUtterances);
console.log('PASS: actual inline Learn + DB logic (rounds, retry, resume, mastery, history, one-card, accuracy, reverse direction, accents, strict code, starred, due, revision invalidation) and duplicate analyzer (five categories, incomplete, blank, edit exclusion, accent preservation, import, review scan, incomplete-card save guard, confirm/cancel, bulk duplicate removal, and valid set save). V5.1: Learn/Quiz/Match/Speed/Lesson choice handlers, Write/True-False grading, blocked storage, malformed intervals, bilingual voice selection, reverse fields, mixed usage annotations, sequence, no wrong-language fallback, independent speech buttons.');
