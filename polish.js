/* Live editor audit. Exact duplicate pairs are the only bulk-removable category. */
const EditorAudit = {
  timer:null, result:null, checkLibrary:false,
  el(id){return document.getElementById(id)},
  rows(){return [...document.querySelectorAll('#card-rows .card-row')]},
  exact(v){return String(v??'').normalize('NFC').trim().replace(/\r\n?/g,'\n')},
  loose(v){return this.exact(v).toLowerCase().replace(/\s+/gu,' ')},
  pair(a,b){return JSON.stringify([a,b])},
  schedule(){clearTimeout(this.timer);this.timer=setTimeout(()=>{if(App.currentPage==='create')this.scan()},100)},
  install(){
    const bar=this.el('v4-editor');
    bar.className='editor-tools';
    bar.innerHTML='<div class="editor-tools-main"><div><strong>Card review</strong><p id="editor-audit-status" role="status">Checking cards…</p></div><button class="btn-outline" id="editor-review-btn" type="button">Review flags</button></div><div class="editor-tools-secondary"><label><input type="checkbox" id="editor-library-check"> Compare with other sets</label><button class="btn-ghost" id="editor-restore" type="button">Restore draft</button><span id="v4-draft-status" role="status">Draft autosave enabled</span></div><div class="editor-audit-panel hidden" id="editor-audit-panel"><div id="editor-audit-list"></div><button class="btn-outline hidden" type="button" id="editor-remove-exact">Remove repeated identical pairs</button></div>';
    this.el('editor-library-check').checked=this.checkLibrary;
    this.el('editor-library-check').onchange=e=>{this.checkLibrary=e.target.checked;this.scan()};
    this.el('editor-review-btn').onclick=()=>{const p=this.el('editor-audit-panel');p.classList.toggle('hidden');this.el('editor-review-btn').textContent=p.classList.contains('hidden')?'Review flags':'Hide review';this.el('editor-review-btn').setAttribute('aria-expanded',!p.classList.contains('hidden'))};
    this.el('editor-review-btn').setAttribute('aria-controls','editor-audit-panel');this.el('editor-review-btn').setAttribute('aria-expanded','false');
    this.el('editor-restore').onclick=()=>Polish.restoreDraft();
    this.el('editor-remove-exact').onclick=()=>this.removeExact();
    this.scan();
  },
  analyze(){
    const items=this.rows().map((row,index)=>{const a=row.querySelector('[data-field=term]'),b=row.querySelector('[data-field=def]');const term=this.exact(a.value),def=this.exact(b.value);return{row,index:index+1,term,def,lt:this.loose(term),ld:this.loose(def),a,b,flags:[]}});
    const complete=items.filter(x=>x.term&&x.def), incomplete=items.filter(x=>!!x.term!==!!x.def);
    const groups=[], exactRemove=[];
    const groupBy=(key)=>{const m=new Map();for(const x of complete){const k=key(x);if(!m.has(k))m.set(k,[]);m.get(k).push(x)}return[...m.values()].filter(g=>g.length>1)};
    const add=(kind,title,group,detail='')=>{groups.push({kind,title,group,detail});const first=group.slice(0,7);for(const x of group)x.flags.push({kind,title,others:first.filter(y=>y!==x).slice(0,6).map(y=>y.index),otherCount:group.length-1,detail})};
    for(const g of groupBy(x=>this.pair(x.term,x.def))){add('exact','Identical card',g);exactRemove.push(...g.slice(1))}
    for(const g of groupBy(x=>this.pair(x.lt,x.ld))){
      if(new Set(g.map(x=>this.pair(x.term,x.def))).size>1)add('possible','Case or spacing variation',g);
    }
    for(const g of groupBy(x=>x.lt)) if(new Set(g.map(x=>x.ld)).size>1)add('term','Same term, different definitions',g);
    for(const g of groupBy(x=>x.ld)) if(new Set(g.map(x=>x.lt)).size>1)add('definition','Same definition, different terms',g);
    if(this.checkLibrary){
      const other=new Map();
      for(const s of DB.Sets.list()){
        if(s.id===CreatePage._editId)continue;
        for(const c of s.cards){const k=this.pair(this.loose(c.term),this.loose(c.definition));if(!other.has(k))other.set(k,new Set());other.get(k).add(s.title)}
      }
      for(const x of complete){const hit=other.get(this.pair(x.lt,x.ld));if(hit){const detail=[...hit].slice(0,3).join(', ')+(hit.size>3?' and '+(hit.size-3)+' more':'');add('library','Similar pair in another set',[x],detail)}}
    }
    return {items,complete,incomplete,groups,exactRemove,flagged:items.filter(x=>x.flags.length)};
  },
  scan(){
    const r=this.result=this.analyze();
    const status=this.el('editor-audit-status'); if(!status)return r;
    const n=r.flagged.length, exact=r.exactRemove.length, incomplete=r.incomplete.length, incompleteSet=new Set(r.incomplete);
    status.textContent=[r.complete.length+' complete',exact?exact+' extra identical '+(exact===1?'pair':'pairs'):null,n?n+' flagged '+(n===1?'card':'cards'):'No duplicate flags',incomplete?incomplete+' incomplete':null].filter(Boolean).join(' · ');
    this.el('card-count-label').textContent=r.complete.length+' complete / '+r.items.length+' rows';
    const review=this.el('editor-review-btn'); review.disabled=!n&&!incomplete;
    if(review.disabled){this.el('editor-audit-panel').classList.add('hidden');review.textContent='Review flags';review.setAttribute('aria-expanded','false')}
    this.el('editor-remove-exact').classList.toggle('hidden',!exact);
    for(const x of r.items){
      const badge=x.row.querySelector('.editor-row-flags');
      if(!badge)continue;
      badge.replaceChildren();
      x.row.classList.remove('v4-duplicate');
      x.row.classList.toggle('editor-exact',x.flags.some(f=>f.kind==='exact'));
      x.row.classList.toggle('editor-flagged',!!x.flags.length);
      x.row.classList.toggle('editor-incomplete',incompleteSet.has(x));
      const reasons=x.flags.map(f=>({kind:f.kind,text:f.title+(f.others.length?' · card'+(f.others.length>1?'s':'')+' '+f.others.slice(0,6).join(', ')+(f.otherCount>6?' +'+(f.otherCount-6)+' more':''):'')+(f.detail?' · '+f.detail:'')}));
      if(incompleteSet.has(x))reasons.push({kind:'incomplete',text:'Missing '+(x.term?'definition':'term')});
      for(const f of reasons){const span=document.createElement('span');span.className='editor-flag flag-'+f.kind;span.textContent=f.text;badge.append(span)}
      badge.classList.toggle('hidden',!reasons.length);
      for(const [field,input] of [['term',x.a],['definition',x.b]]){
        input.setAttribute('aria-label','Card '+x.index+' '+field);
        const invalid=incompleteSet.has(x)&&!input.value.trim();
        input.setAttribute('aria-invalid',invalid?'true':'false');
        if(reasons.length)input.setAttribute('aria-describedby',badge.id);else input.removeAttribute('aria-describedby');
      }
    }
    const list=this.el('editor-audit-list'); list.replaceChildren();
    if(!r.groups.length&&!incomplete){list.textContent='No duplicate or incomplete cards.';return r}
    const note=document.createElement('p');note.className='editor-audit-note';note.textContent='Repeated terms and definitions may be intentional. Only identical pairs can be removed in bulk.';list.append(note);
    const addGroup=(title,group,detail='')=>{
      const row=document.createElement('div');row.className='editor-audit-group';
      const label=document.createElement('div');const strong=document.createElement('strong');strong.textContent=title;const sub=document.createElement('small');sub.textContent=detail||('Cards '+group.slice(0,20).map(x=>x.index).join(', ')+(group.length>20?' +'+(group.length-20)+' more':''));label.append(strong,sub);
      const b=document.createElement('button');b.className='btn-ghost';b.type='button';b.textContent='Go to card '+group[0].index;b.onclick=()=>this.jump(group[0]);row.append(label,b);list.append(row);
    };
    // Cap rendered group summaries; every individual row still has its complete flags.
    r.groups.slice(0,100).forEach(g=>addGroup(g.title,g.group,g.detail?'Card '+g.group[0].index+' · '+g.detail:''));
    if(r.groups.length>100){const p=document.createElement('p');p.textContent=(r.groups.length-100)+' additional groups are marked on their cards.';list.append(p)}
    r.incomplete.slice(0,30).forEach(x=>addGroup('Incomplete card',[x]));
    return r;
  },
  jump(item){item.row.scrollIntoView({block:'center',behavior:'smooth'});(item.term?item.b:item.a).focus({preventScroll:true})},
  removeExact(){
    const r=this.scan(),n=r.exactRemove.length;if(!n)return;
    if(!confirm('Remove '+n+' additional identical '+(n===1?'card':'cards')+'? The first card in each group will be kept.'))return;
    r.exactRemove.forEach(x=>x.row.remove());CreatePage.renumber();this.scan();Polish.saveDraft();Toast.show('Removed '+n+' repeated '+(n===1?'card':'cards')+'.','success');
  }
};

/* V4 local-first polish; no changes to existing storage schema. */
const Polish={
 get(k,d){return Advanced.read('v4_'+k,d)}, put(k,v){Advanced.save('v4_'+k,v)},
 recent(id){if(!id)return;this.put('recent',[id,...this.get('recent',[]).filter(x=>x!==id)].slice(0,100))},
 library(){const search=document.getElementById('sets-search');if(!search)return;let bar=document.getElementById('v4-library');if(!bar){bar=document.createElement('div');bar.id='v4-library';bar.className='v4-toolbar';search.parentElement.after(bar)}const folders=[...new Set(DB.Sets.list().map(s=>Advanced.read('folders',{})[s.id]?.path||s.subject))].sort();bar.innerHTML=`<label>Folder <select id="v4-folder"><option value="">All folders</option>${folders.map(f=>`<option>${_esc(f)}</option>`).join('')}</select></label><label>Sort <select id="v4-sort"><option value="recent">Recently studied</option><option value="title">Title A–Z</option><option value="due">Most due</option><option value="updated">Last edited</option></select></label><label><input type="checkbox" id="v4-starred"> Has starred terms</label>`;bar.querySelectorAll('select,input').forEach(x=>x.onchange=()=>SetsPage.filterSets(search.value));SetsPage.filterSets(search.value)},
 draft(){return {id:CreatePage._editId,title:document.getElementById('new-set-title').value,subject:document.getElementById('new-set-subject').value,desc:document.getElementById('new-set-desc').value,cards:CreatePage._collectCards()}},
 saveDraft(){if(App.currentPage!=='create')return;const d=this.draft();if(!d.title.trim()&&!d.desc.trim()&&!d.cards.length)return;try{this.put('draft',d);const status=document.getElementById('v4-draft-status');if(status)status.textContent='Draft saved locally'}catch{Toast.show('Draft could not be saved.')}},
 editor(){let b=document.getElementById('v4-editor');if(!b){b=document.createElement('div');b.id='v4-editor';document.getElementById('card-rows').before(b)}EditorAudit.install();},
 restoreDraft(){const d=this.get('draft',null);if(!d)return Toast.show('No saved draft.');if(d.id&&!DB.Sets.get(d.id))return Toast.show('Original set no longer exists.');if(!confirm('Replace the current editor contents with the saved draft?'))return;CreatePage._editId=d.id;document.getElementById('create-title').textContent=d.id?'Edit Set':'Create Set';CreatePage._rowCount=0;document.getElementById('edit-set-id').value=d.id||'';document.getElementById('new-set-title').value=d.title;document.getElementById('new-set-subject').value=d.subject;document.getElementById('new-set-desc').value=d.desc;document.getElementById('card-rows').innerHTML='';d.cards.forEach(c=>CreatePage.addRow(c));if(!d.cards.length)CreatePage.addRow();CreatePage.renumber();EditorAudit.scan();this.saveDraft()},
 duplicates(){EditorAudit.scan()},
 reorder(row,delta){const other=delta<0?row.previousElementSibling:row.nextElementSibling;if(!other)return;if(delta<0)other.before(row);else other.after(row);CreatePage.renumber();this.saveDraft()},
 flashTools(){let b=document.getElementById('v4-flash');if(!b){b=document.createElement('div');b.id='v4-flash';b.className='v4-toolbar';document.getElementById('fc-inner').parentElement.before(b)}const c=FlashcardPage._cards[FlashcardPage._index];b.innerHTML=`<button class="btn-outline" onclick="Polish.starFlash()">${Studio.stars()[c.id]?'★ Starred':'☆ Star'}</button><button class="btn-outline" onclick="Polish.starRound()">Study starred</button><button class="btn-outline" onclick="FlashcardPage.shuffle()">Shuffle</button><small>Space: flip · ← →: navigate · 1: known · 2: learning</small>`},
 starFlash(){const c=FlashcardPage._cards[FlashcardPage._index],s=Studio.stars();s[c.id]=!s[c.id];localStorage.setItem('quizly_stars',JSON.stringify(s));this.flashTools()},
 starRound(){const cards=DB.Sets.get(FlashcardPage._setId).cards.filter(c=>Studio.stars()[c.id]);if(!cards.length)return Toast.show('No starred cards in this set.');FlashcardPage._all=cards;FlashcardPage._begin()}
};
const pNav=App.navigate;App.navigate=function(page,id){if(this.currentPage==='create'&&page!=='create'&&!Polish.saving)Polish.saveDraft();pNav.call(this,page,id);if(['detail','flashcards','learn','quiz','match','write','lesson','speed','tf','hangman','customtest'].includes(page))Polish.recent(this.activeSetId);if(page==='sets')Polish.library();if(page==='create')Polish.editor()};
SetsPage.filterSets=function(query){const q=query.toLowerCase().trim(),f=document.getElementById('v4-folder')?.value||'',sort=document.getElementById('v4-sort')?.value||'recent',star=document.getElementById('v4-starred')?.checked,meta=Advanced.read('folders',{}),recent=Polish.get('recent',[]),stars=Studio.stars();let sets=this._all.filter(s=>[s.title,s.subject,s.description,meta[s.id]?.path,meta[s.id]?.tags].join(' ').toLowerCase().includes(q)&&(!f||(meta[s.id]?.path||s.subject)===f)&&(!star||s.cards.some(c=>stars[c.id])));const rank=id=>recent.includes(id)?recent.indexOf(id):9999;sets.sort((a,b)=>sort==='title'?a.title.localeCompare(b.title):sort==='due'?Studio.due(b).length-Studio.due(a).length:sort==='updated'?b.updatedAt.localeCompare(a.updatedAt):rank(a.id)-rank(b.id));this._render(sets)};
const pRow=CreatePage.addRow;CreatePage.addRow=function(c){pRow.call(this,c);const r=document.getElementById('card-rows').lastElementChild,h=r.querySelector('.card-row-header'),b=document.createElement('div');b.className='editor-row-actions';const remove=h.querySelector('.card-row-remove');b.innerHTML='<button type="button" class="btn-ghost" aria-label="Move card up" title="Move up">↑</button><button type="button" class="btn-ghost" aria-label="Move card down" title="Move down">↓</button>';b.children[0].onclick=()=>Polish.reorder(r,-1);b.children[1].onclick=()=>Polish.reorder(r,1);b.append(remove);h.append(b);EditorAudit.schedule()};
const pRenumber=CreatePage.renumber;CreatePage.renumber=function(){pRenumber.call(this);EditorAudit.schedule()};
const pSave=CreatePage.save;CreatePage.save=function(){Polish.saving=true;try{pSave.call(this);if(App.currentPage!=='create')Polish.put('draft',null)}finally{Polish.saving=false}};
document.addEventListener('input',e=>{if(App.currentPage==='create'&&e.target.closest('.create-form')){Polish.saveDraft();if(e.target.matches('.card-textarea'))EditorAudit.schedule()}});
const pRemove=CreatePage.removeRow;CreatePage.removeRow=function(b){pRemove.call(this,b);this.renumber();Polish.saveDraft();EditorAudit.scan()};
const pFlash=FlashcardPage._render;FlashcardPage._render=function(){pFlash.call(this);Polish.flashTools()};
const pMatch=MatchPage._build;MatchPage._build=function(){pMatch.call(this);this._tiles.forEach(t=>{const el=document.getElementById('mt-'+t.id);el.draggable=true;el.tabIndex=0;el.setAttribute('role','button');el.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();el.click()}};el.ondragstart=e=>{if(el.classList.contains('matched')){e.preventDefault();return}e.dataTransfer.setData('text/plain',t.id);this._startTimer()};el.ondragover=e=>e.preventDefault();el.ondrop=e=>{e.preventDefault();const from=this._tiles.find(x=>x.id===e.dataTransfer.getData('text/plain'));if(!from||from.id===t.id)return;const source=document.getElementById('mt-'+from.id);if(source.classList.contains('matched')||el.classList.contains('matched'))return;if(this._selected)this._selected.el.classList.remove('selected');this._selected=null;this._click(from.id,from.pairId,source);this._click(t.id,t.pairId,el)}});};
const pFinish=MatchPage._finish;MatchPage._finish=function(){pFinish.call(this);const records=Polish.get('match_records',{}),key=this._setId+':'+this._total,old=records[key],best=old==null||this._secs<old;if(best){records[key]=this._secs;Polish.put('match_records',records)}document.getElementById('match-result-sub').textContent+=` ${best?'New personal best!':'Personal best: '+old.toFixed(1)+'s.'}`};
const pTyped=Utils.checkTyped;Utils.checkTyped=function(input,answer){if(/[=<>*\/\\|;{}()[\]`$#]|^\s*(sudo|chmod|grep|ls|cd|rm|cp|mv|git|apt|python)\s/i.test(answer))return String(input).trim()===String(answer).trim()?'exact':'wrong';return pTyped.call(this,input,answer)};
const pTest=AdvancedTest.start;AdvancedTest.start=function(){this.q=null;pTest.call(this);if(!this.q||!this.q.length)return;this.q=Utils.shuffle(this.q);for(const q of this.q){if(q.type==='tf'){const key=q.prompt===q.c.term?'definition':'term',right=q.c[key],wrong=q.opts.filter(x=>x!==right);q.shown=wrong.length&&Math.random()<.5?Utils.shuffle(wrong)[0]:right;q.correct=q.shown===right?'True':'False'}}this.render()};
