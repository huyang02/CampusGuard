const deadlines=require('./deadlines')
const {copySummary,disposeCopy,toggleHistory}=require('../../utils/order-summary')
const sheet=require('../../utils/filter-sheet')
const feedback=require('../../utils/feedback')
const evidence=require('../../api/evidence')
const {storageOwner}=require('../../api/transport')
const {place,location,searchPlace}=require('../../api/campus')
const {finishListFade}=require('../../utils/list-fade')
const {loadPage}=require('../../api/list-page')
const {childSession,request,previewPhoto,releasePreview}=require('../../api/transport')
const navigation=require('../../utils/page-navigation')
const orderMap=require('../../api/order-map')
const emptyQuery=()=>({keyword:'',from:'',to:'',late:false})
function queryString(q){
  return (q.keyword?'&keyword='+encodeURIComponent(searchPlace(q.keyword)):'')+
    (q.from?'&from='+q.from:'')+(q.to?'&to='+q.to:'')+(q.late?'&overdue=true':'')
}
const states={unassigned:'待派单',assigned:'待整改',review:'待复查',closed:'已关闭',void:'已作废'}
const categories={passage:'通道占用',light:'照明故障',other:'其他隐患'}
const events={create:'创建工单',link:'关联上报',assign:'派单',transfer:'转派',submit:'提交整改',return:'退回整改',approve:'通过复查',void:'作废',merge:'合并工单'}
const china=ms=>new Date(ms+8*3600000).toISOString()
const time=v=>v?china(Date.parse(v)).slice(0,16).replace('T',' '):''
function decorate(o){
  return {...o,location:location(o.pointName),pointName:place(o.pointName),label:states[o.status],type:categories[o.category]||o.category,
    due:time(o.dueAt),urgent:o.priority==='priority'}
}
function describe(o){
  const evidence=[
    ...o.sources.map((r,i)=>({key:'source-'+r.id,title:'现场记录 '+(i+1),note:r.note,date:time(r.createdAt),fileIds:r.fileIds})),
    ...o.rounds.map(r=>({key:'round-'+r.id,title:'第 '+r.roundNo+' 轮整改 · '+r.workerName,note:r.note,date:time(r.submittedAt),
      fileIds:r.fileIds,review:r.decision?((r.decision==='return'?'退回整改':'通过复查')+' · '+time(r.reviewedAt)):'待复查',reason:r.reason||''}))
  ]
  return {...decorate(o),evidence,sources:o.sources.map(r=>({id:r.id})),rounds:o.rounds.map(r=>({id:r.id,roundNo:r.roundNo})),
    events:o.events.map(e=>({id:e.id,actor:e.actor,reason:e.reason||'',label:events[e.action]||e.action,date:time(e.at),
    change:e.targetCode?e.sourceCode+' → '+e.targetCode:(e.oldAssigneeName?e.oldAssigneeName+' → ':'')+(e.assigneeName||'')}))}
}
module.exports=()=>({
  ...deadlines.methods,
  ...feedback.methods,
  ...navigation,
  ...sheet.methods('queryOpen'),
  ...orderMap.actions,
  backPage(){
    if(this.data.presetOpen)return this.closePresets()
    if(this.data.queryOpen)return this.closeSheet()
    if(this.data.writing||this.data.uploading)return
    if(this.data.mapView){
      if(this.data.mapPoint)return this.back()
      return this.exitOrderMap()
    }
    return navigation.backPage.call(this)
  },
  finishListFade,
  toggleHistory,
  copyOrder(e){
    const {detail,rows,loading}=this.data
    if(loading||this.gone||!this.session)return
    const id=e.currentTarget.dataset.id
    const order=detail||rows.find(row=>row.id===id)
    if(order&&order.id===id)copySummary(this,order)
  },
  data:{...deadlines.initial,cue:null,noticeConfirmed:false,...sheet.initial,queryOpen:false,queryLabel:'',queryError:'',criteria:emptyQuery(),queryDraft:emptyQuery(),formTips:evidence.formTips,formState:'',embedded:false,direct:false,fading:false,filtered:false,opening:false,retiring:'',targets:[],targetId:'',photos:[],uploading:false,managed:false,filter:'',filters:[],loading:true,writing:false,rows:[],page:0,total:0,
    mapView:false,mapPoint:null,orderMap:null,
    copiedOrderId:'',historyOpen:false,detail:null,operation:'',people:[],workerQuery:'',matches:{},matchCount:0,workerName:'',assigneeId:'',priority:'regular',date:'',clock:'',quickHours:'',today:'',
    reason:'',error:'',notice:'',conflictReason:'',previewing:'',selecting:false,editing:false},
  onLoad(q){
    const target=q.targetId||q.noticeId
    this.noticeTarget=/^[1-9][0-9]{0,19}$/.test(target||'')?target:null
    const managed=q.scope==='managed'
    this.scope=managed?'managed':'mine'
    this.seq=0
    const filters=(managed?['unassigned','assigned','']:['assigned','review','']).map(id=>({id,label:states[id]||'全部'}))
    this.setData({direct:!!this.noticeTarget&&this.data.embedded,managed,filters,filter:filters[0].id})
    return this.start()
  },
  onHide(){releasePreview(this,true);evidence.flush(this);this.hidden=true},
  onShow(){
    if(!this.hidden)return
    this.hidden=false
    if(!this.data.loading&&!this.data.writing&&!this.data.uploading&&!this.data.selecting&&this.session){
      if(this.data.mapView&&!this.data.detail)return this.data.mapPoint?this.list():this.showOrderMap()
      if(this.data.managed&&this.data.operation!=='review')return
      return this.data.detail?this.read(this.data.detail.id):this.list()
    }
  },
  onUnload(){disposeCopy(this);releasePreview(this);evidence.flush(this);sheet.dispose(this);feedback.dispose(this);clearTimeout(this.queryTimer);this.finishListFade();this.seq++;this.gone=true;this.session=null},
  async start(){
    evidence.flush(this)
    const seq=++this.seq
    this.setData({loading:true,error:''})
    try{
      const {sessionToken:token,draftOwner,profile}=await childSession(this.forceLogin,this.data.embedded)
      if(seq!==this.seq)return
      this.draftOwner=draftOwner||storageOwner(profile?.id)
      this.session=token
      if(this.data.mapView)return this.showOrderMap()
      if(this.noticeTarget){
        const id=this.noticeTarget
        if(!this.data.direct)this.noticeTarget=null
        return this.read(id)
      }
      return this.list()
    }catch(err){if(seq===this.seq)this.fail(err)}
  },
  fail(err){
    if(this.gone)return
    const clear=err.statusCode===401||err.statusCode===403
    if(clear){
      releasePreview(this)
      evidence.flush(this)
      this.formKey=null
      this.forceLogin=true
      this.mapResult=null
      this.setData({orderMap:null,mapPoint:null})
      this.session=null
      this.pending=null
      this.setData({detail:null,targets:[],retiring:'',photos:[],editing:false,conflictReason:'',rows:[],page:0,total:0,operation:'',people:[],notice:'',reason:''})
    }
    this.setData({fading:false,opening:false,loading:false,writing:false,selecting:false,error:err.message})
  },
  retry(){
    if(this.data.direct||!this.session)return this.start()
    if(this.data.detail)return this.read(this.data.detail.id)
    if(this.data.mapView&&!this.data.mapPoint)return this.showOrderMap()
    return this.list()
  },
  async list(append=false,selection){
    releasePreview(this)
    evidence.flush(this)
    const {filter}=selection||this.data
    const page=append?this.data.page+1:1
    const criterion=this.data.mapPoint?'&openOnly=true&pointId='+this.data.mapPoint.pointId:(filter?'&status='+filter:'')+queryString(this.data.criteria)
    return loadPage(this,'/orders?scope='+this.scope+'&page='+page+'&size=20'+criterion,{
      page,selection,reset:{targets:[],retiring:'',photos:[],reason:'',editing:false,conflictReason:'',operation:'',people:[],selecting:false},
      decorate:row=>{
        const {id,code,status,overdue,location,type,label,due,urgent,assigneeName}=decorate(row)
        return {id,code,status,overdue,location,type,label,due,urgent,assigneeName:assigneeName||''}
      }})
  },
  more(){if(!this.data.loading)return this.list(true)},
  back(){
    if(this.data.writing||this.data.uploading)return
    if(this.data.mapPoint&&!this.data.opening&&!this.data.detail)return this.showOrderMap()
    evidence.flush(this)
    this.pending=null
    this.setData({notice:''})
    if(!this.session)return this.start()
    return this.list()
  },
  toggleQuery(){
    if(this.data.queryOpen)return this.closeSheet()
    this.openSheet()
  },
  clearKeyword(){
    this.setData({queryDraft:{...this.data.queryDraft,keyword:''}})
    return this.applyQuery()
  },
  editQuery(e){
    const field=e.currentTarget.dataset.field
    const value=field==='late'?!this.data.queryDraft.late:e.detail.value
    this.setData({queryDraft:{...this.data.queryDraft,[field]:value},queryError:''})
    clearTimeout(this.queryTimer)
    if(field==='keyword'){
      this.queryTimer=setTimeout(()=>this.applyQuery(),220)
    }else return this.applyQuery()
  },
  applyQuery(e){
    clearTimeout(this.queryTimer)
    if(!this.session||this.data.detail||this.data.opening||this.data.mapView)return
    const reset=e?.currentTarget?.dataset.reset
    const criteria=reset?emptyQuery():{...this.data.queryDraft}
    criteria.keyword=criteria.keyword.trim()
    const {keyword,from,to,late}=criteria
    if(keyword&&!searchPlace(keyword))return this.setData({queryError:'请输入工单号或地点'})
    if(from&&to&&from>to)return this.setData({queryError:'开始日期不能晚于结束日期'})
    const queryLabel=[keyword,from&&from+' 起',to&&to+' 止',late&&'已逾期'].filter(Boolean).join(' · ')
    if(reset)this.closeSheet()
    this.setData({criteria,queryLabel,...(reset?{queryDraft:criteria}:{}),queryError:'',error:''})
    return this.list(false,{filter:queryLabel?'':this.data.filters[0].id})
  },
  filterBy(e){
    const filter=e.currentTarget.dataset.id
    if(!this.session||(this.data.loading&&!this.data.fading)||filter===this.data.filter)return
    return this.list(false,{filter})
  },
  open(e){
    if(this.data.loading)return
    this.setData({notice:''})
    return this.read(e.currentTarget.dataset.id)
  },
  async read(id){
    releasePreview(this)
    evidence.flush(this)
    const {detail,photos,reason,operation:previous}=this.data
    const seq=++this.seq
    this.setData({loading:true,opening:true,historyOpen:false,detail:null,targets:[],retiring:'',error:'',operation:'',people:[],editing:false,selecting:false,rows:[],
      page:0,total:0,assigneeId:'',priority:'regular',today:china(Date.now()).slice(0,10),date:'',clock:'',quickHours:'',reason:''})
    wx.pageScrollTo({scrollTop:0,duration:0})
    try{
      const order=await request('/orders/'+id,this.session)
      if(seq!==this.seq)return
      const allowed=this.data.managed?['assign','transfer','review']:['submit']
      const operation=order.actions.find(a=>allowed.includes(a))||''
      const keep=['submit','review'].includes(operation)&&detail?.id===id&&detail.version===order.version&&operation===previous
      const draft=this.draftOwner&&this.draftOwner+':repair:'+order.id
      this.formKey=null
      this.setData({photos:keep?photos:[],reason:keep?reason:''})
      this.setData({opening:false,loading:false,detail:{...describe(order),canMerge:order.actions.includes('merge'),canVoid:order.actions.includes('void')},operation})
      if(operation==='submit'){
        if(keep)this.formKey=draft
        else evidence.restore(this,draft)
      }else if(!this.data.managed&&draft)evidence.clear(draft)
    }catch(err){if(seq===this.seq)this.fail(err)}
  },
  async prepareRetire(e){
    const {detail,operation,writing,selecting,editing}=this.data
    const action=e.currentTarget.dataset.id
    if(operation!=='assign'||editing||writing||selecting||!detail.actions.includes(action))return
    const seq=this.seq
    this.setData({retiring:action,targets:[],targetId:'',error:'',notice:'',reason:''})
    if(action!=='merge')return
    this.setData({selecting:true})
    try{
      const targets=[]
      const query='/orders?scope=managed&openOnly=true&pointId='+detail.pointId+'&category='+encodeURIComponent(detail.category)
      for(let page=1;;page++){
        const group=await request(query+'&size=100&page='+page,this.session)
        if(seq!==this.seq)return
        targets.push(...group.items)
        if(!group.items.length||targets.length>=group.total)break
      }
      this.setData({selecting:false,targets:targets.filter(o=>o.id!==detail.id).map(o=>({...decorate(o),date:time(o.originalTime)}))})
    }catch(err){if(seq===this.seq)this.fail(err)}
  },
  cancelRetire(){
    if(!this.data.writing&&!this.data.selecting)this.setData({retiring:'',reason:'',targets:[],error:''})
  },
  async retire(){
    const {retiring,detail,targets,targetId,reason,writing,selecting}=this.data
    if(!detail||!retiring||writing||selecting||!this.session)return
    const merge=retiring==='merge'
    const target=targets.find(o=>o.id===targetId)
    if(merge&&!target)return this.setData({error:'请选择要保留的工单'})
    if(!reason.trim())return this.setData({error:'请填写处理原因'})
    const data={version:detail.version,reason:reason.trim()}
    if(merge)Object.assign(data,{targetOrderId:target.id,targetVersion:target.version})
    this.setData({writing:true,error:''})
    const confirmed=await new Promise(resolve=>wx.showModal({
      title:merge?'确认合并工单':'确认作废工单',
      content:merge?('将 '+detail.code+' 的全部上报移至 '+target.code+'，原工单将作废。'):
        ('作废 '+detail.code+' 后，关联上报将显示未受理。'),
      confirmText:merge?'合并':'作废',success:r=>resolve(r.confirm),fail:()=>resolve(false)
    }))
    if(this.gone)return
    if(!confirmed)return this.setData({writing:false})
    return this.send('/orders/'+detail.id+'/'+retiring,data,merge?'已并入 '+target.code:'工单已作废')
  },
  async begin(){
    const {detail,writing,operation,selecting}=this.data
    if(!operation||writing||selecting)return
    const seq=this.seq
    this.setData({selecting:true,error:'',notice:''})
    try{
      const people=[]
      for(let page=1;;page++){
        const group=await request('/assignees?role=worker&areaId='+detail.areaId+'&size=100&page='+page,this.session)
        if(seq!==this.seq)return
        people.push(...group.items)
        if(!group.items.length||people.length>=group.total)break
      }
      this.setData({...(operation==='assign'?deadlines.load(this):{}),
        people:people.filter(p=>p.id!==detail.assigneeId).map(p=>({...p,initial:Array.from(p.name)[0]})),
        workerQuery:'',matches:{},matchCount:0,workerName:'',selecting:false,editing:true})
    }catch(err){if(seq===this.seq)this.fail(err)}
  },
  searchWorker(e){
    const workerQuery=e.detail.value
    const term=workerQuery.trim().toLowerCase()
    const matches={}
    for(const p of this.data.people)if(p.name.toLowerCase().includes(term))matches[p.id]=true
    this.setData({workerQuery,matches,matchCount:Object.keys(matches).length})
  },
  choose(e){
    if(this.data.writing)return
    const {field,id}=e.currentTarget.dataset
    if(field==='assigneeId'){
      const worker=this.data.people.find(p=>p.id===id)
      if(worker)this.setData({assigneeId:id,workerName:worker.name,error:''})
      return
    }
    if(field==='hours'){
      if(!this.data.presets.some(p=>p.pinned&&p.hours===id))return
      const due=china(Date.now()+Math.round(Number(id)*60)*60000)
      this.setData({date:due.slice(0,10),clock:due.slice(11,16),quickHours:id,error:''})
    }else this.setData({[field]:id,error:''})
  },
  pickDeadline(e){
    if(this.data.writing||this.data.operation!=='assign')return
    const {field}=e.currentTarget.dataset
    this.setData({[field]:e.detail.value,quickHours:'',error:''})
  },
  flushInput:evidence.flushInput,
  input(e){
    evidence.input(this,e.currentTarget.dataset.field,e.detail.value)
  },
  async preview(e){
    if(this.data.previewing||!e.currentTarget.dataset.id||this.data.writing)return
    const id=e.currentTarget.dataset.id,seq=this.seq
    this.setData({previewing:id})
    try{await previewPhoto(id,this.session,()=>seq===this.seq&&!this.hidden&&!this.gone,this)}
    catch(err){if(seq===this.seq)this.fail(err)}
    finally{if(!this.gone)this.setData({previewing:''})}
  },
  photo:evidence.photo,
  previewLocal:evidence.previewLocal,
  discardForm:evidence.discardForm,
  async finishRound(e){
    const {operation,detail,reason,photos,writing,uploading}=this.data
    if(!detail||writing||uploading||!this.session)return
    const data={version:detail.version}
    const invalid=error=>{evidence.flush(this);this.setData({error})}
    if(operation==='submit'){
      if(!reason.trim())return invalid('请填写整改说明')
      if(!photos.length||photos.some(p=>!p.fileId||Date.parse(p.expiresAt)<=Date.now()))return invalid('请上传至少一张照片，移除过期照片或重试失败项')
      data.note=reason.trim()
      data.fileIds=photos.map(p=>p.fileId)
      return this.send('/orders/'+detail.id+'/rounds',data,'整改已提交，等待复查')
    }
    if(operation!=='review')return
    const decision=e.currentTarget.dataset.id
    if(decision==='return'&&!reason.trim())return invalid('请填写退回原因')
    data.review={decision}
    if(reason.trim())data.review.reason=reason.trim()
    return this.send('/rounds/'+detail.rounds[0].id+'/review',data,decision==='approve'?'复查通过，工单已关闭':'已退回整改')
  },
  async submit(){
    const {detail,operation,people,assigneeId,date,clock,priority,reason,writing,editing}=this.data
    if(!detail||!operation||!editing||writing||this.data.presetOpen||!this.session)return
    const invalid=error=>this.setData({error})
    const worker=people.find(p=>p.id===assigneeId)
    if(!worker)return invalid('请选择整改员')
    const data={version:detail.version,assigneeId}
    if(operation==='assign'){
      const due=Date.parse(date+'T'+clock+':00+08:00')
      if(!date||!clock||!Number.isFinite(due)||due<=Date.now())return invalid('请选择将来的整改期限')
      Object.assign(data,{priority,dueAt:new Date(due).toISOString()})
    }else{
      if(!reason.trim())return invalid('请填写转派原因')
      data.reason=reason.trim()
    }
    const route='/orders/'+detail.id+'/'+operation
    return this.send(route,data,operation==='assign'?'已派单给'+worker.name:'已转派给'+worker.name+'，期限不变')
  },
  async send(route,data,notice){
    const {detail,reason}=this.data
    const payload=route+JSON.stringify(data)
    if(this.pending?.payload!==payload)this.pending={payload,requestId:'dispatch-'+Date.now()+'-'+Math.random()}
    this.setData({writing:true,error:''})
    try{
      const draft=this.data.operation==='submit'&&this.formKey,attempt=this.pending.requestId
      if(draft)evidence.save(this)
      await request(route,this.session,{...data,requestId:attempt},detail)
      if(draft)evidence.clear(draft,attempt)
      if(this.gone)return
      if(this.data.embedded)this.triggerEvent?.('changed')
      this.pending=null
      feedback.success(this,notice)
      this.setData({writing:false,noticeConfirmed:true,conflictReason:'',notice,photos:[],reason:''})
      return this.read(detail.id)
    }catch(err){
      if(this.gone)return
      if(err.statusCode===409){
        this.pending=null
        this.setData({writing:false,noticeConfirmed:false,notice:err.message,conflictReason:reason})
        return this.read(detail.id)
      }
      this.fail(err)
    }
  }
})
