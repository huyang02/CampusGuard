const feedback=require('../../utils/feedback')
const evidence=require('../../api/evidence')
const {storageOwner}=require('../../api/transport')
const {place,location}=require('../../api/campus')
const {fadeOut,finishListFade}=require('../../utils/list-fade')
const {request,childSession,previewPhoto}=require('../../api/transport')
const navigation=require('../../utils/page-navigation')
const kinds={passage:'通道占用',light:'照明故障',other:'其他隐患'}
const progress={received:'已收到',accepted:'已受理',handling:'处理中',resolved:'已处理',rejected:'未受理',withdrawn:'已撤回'}
const orderState={unassigned:'待派发',assigned:'整改中',review:'待复查'}
const titles={accept:'新建工单',link:'关联工单',reject:'不予受理',withdraw:'撤回上报'}
const key=()=>Date.now()+'-'+Math.random()
function localTime(value){
  const time=new Date(Date.parse(value)+28800000).toISOString()
  return time.slice(5,10)+' '+time.slice(11,16)
}
function decorate(row,inbox){
  return {...row,location:location(row.pointName),pointName:place(row.pointName),date:localTime(row.createdAt),type:kinds[row.category]||row.category,
    label:inbox&&row.status==='pending'?'待受理':progress[row.progress],
    canReview:inbox&&row.actions.includes('accept'),
    canWithdraw:!inbox&&row.actions.includes('withdraw')}
}
module.exports=()=>({
  ...feedback.methods,
  ...navigation,
  finishListFade,
  data:{cue:null,noticeConfirmed:false,formTips:evidence.formTips,formState:'',embedded:false,direct:false,fading:false,filtered:false,opening:false,
    inbox:false,compose:false,student:false,waiting:true,shownWaiting:true,loading:true,writing:false,
    error:'',notice:'',rows:[],detail:null,total:0,page:0,locations:[],pointId:'',
    kinds:Object.entries(kinds).map(([id,name])=>({id,name})),category:'',note:'',photos:[],
    action:'',actionTitle:'',reason:'',orders:[],orderId:'',previewing:'',uploading:false
  },
  onLoad(q){
    this.noticeTarget=/^[1-9][0-9]{0,19}$/.test(q.noticeId||'')?q.noticeId:null
    this.scope=q.scope==='inbox'?'inbox':'mine'
    this.newReport=q.scope==='new'
    this.seq=0
    this.setData({direct:!!this.noticeTarget&&this.data.embedded,inbox:this.scope==='inbox'})
    return this.start()
  },
  onUnload(){feedback.dispose(this);this.finishListFade();this.seq++;this.session=null;this.gone=true},
  async start(){
    const seq=++this.seq
    this.setData({loading:true,error:''})
    try{
      const {sessionToken:token,profile}=await childSession(this.forceLogin,this.data.embedded)
      const me=profile||await request('/me',token)
      if(seq!==this.seq)return
      const student=me.grants.some(g=>g.role==='student')
      if(me.binding!=='approved'||(this.data.inbox&&!me.grants.some(g=>g.role==='admin')))
        throw new Error('当前身份无法使用此入口')
      if(this.owner&&this.owner!==me.id){
        this.pending=null
        this.setData({pointId:'',category:'',note:'',photos:[],reason:'',rows:[],detail:null,notice:''})
      }
      this.owner=me.id
      this.session=token
      this.setData({student,loading:false})
      if(this.newReport&&student)return this.compose()
      if(this.noticeTarget){
        const id=this.noticeTarget
        if(!this.data.direct)this.noticeTarget=null
        return this.open({currentTarget:{dataset:{id}}})
      }
      return this.list()
    }catch(err){if(seq===this.seq)this.fail(err)}
  },
  fail(err){
    if(this.gone)return
    if([401,403].includes(err.statusCode)){
      this.formKey=null
      this.forceLogin=true
      this.session=null
      this.pending=null
      this.setData({rows:[],detail:null,compose:false,notice:'',locations:[],photos:[],note:'',pointId:'',reason:'',orders:[],action:''})
    }
    this.setData({fading:false,opening:false,loading:false,writing:false,error:err.message})
  },
  retry(){
    if(this.data.direct||!this.session)return this.start()
    if(this.data.compose)return this.compose()
    return this.list()
  },
  async list(append=false,selection){
    if(!this.session)return this.start()
    if(this.data.direct)return this.open({currentTarget:{dataset:{id:this.noticeTarget}}})
    const seq=++this.seq
    const {inbox}=this.data
    const {waiting}=selection||this.data
    const page=append?this.data.page+1:1
    const fade=selection&&fadeOut(this)
    if(selection)this.setData({...selection,notice:'',fading:true,loading:true})
    else this.setData({fading:false,filtered:false,opening:false,loading:true,compose:false,error:'',detail:null,action:'',orders:[],...(!append?{rows:[],page:0,total:0}:{})})
    try{
      const result=await request('/reports?scope='+this.scope+'&page='+page+'&size=20'+(inbox&&waiting?'&status=pending':''),this.session)
      if(fade)await fade
      if(seq!==this.seq)return
      const rows=result.items.map(row=>decorate(row,inbox))
      this.setData({loading:false,fading:false,filtered:!!selection,shownWaiting:waiting,error:'',page,rows:append?this.data.rows.concat(rows):rows,total:result.total})
    }catch(err){
      if(seq!==this.seq)return
      if(selection)this.setData({rows:[],page:0,total:0})
      this.fail(err)
    }
  },
  more(){if(!this.data.loading)return this.list(true)},
  back(){
    if(this.data.uploading||this.data.writing)return
    this.newReport=false
    return this.list()
  },
  filter(e){
    const waiting=e.currentTarget.dataset.mode==='pending'
    if(!this.session||(this.data.loading&&!this.data.fading)||waiting===this.data.waiting)return
    return this.list(false,{waiting})
  },
  async all(route){
    const rows=[]
    const seq=this.seq
    for(let page=1;seq===this.seq;page++){
      const data=await request(route+'&page='+page+'&size=100',this.session)
      rows.push(...data.items)
      if(!data.items.length||rows.length>=data.total)return rows
    }
    return []
  },
  async compose(){
    const seq=++this.seq
    this.setData({compose:true,loading:true,notice:'',error:'',locations:[]})
    try{
      const locations=(await this.all('/points?scope=report')).map(p=>({...p,name:place(p.name)}))
      if(seq!==this.seq)return
      this.setData({loading:false,locations,pointId:locations.some(p=>p.id===this.data.pointId)?this.data.pointId:''})
      const owner=storageOwner(this.owner)
      if(owner&&this.formKey!==owner+':report')evidence.restore(this,owner+':report',locations)
    }catch(err){if(seq===this.seq)this.fail(err)}
  },
  async open(e){
    if(this.data.loading)return
    const seq=++this.seq
    const id=e.currentTarget.dataset.id
    this.setData({loading:true,opening:true,notice:this.data.direct?this.data.notice:'',error:'',orders:[],action:'',reason:'',orderId:''})
    try{
      const row=await request('/reports/'+id,this.session)
      if(seq!==this.seq)return
      const detail=decorate(row,this.data.inbox)
      let orders=[]
      if(detail.canReview){
        orders=await this.all('/orders?openOnly=true&pointId='+row.pointId+'&category='+encodeURIComponent(row.category))
        orders=orders.map(o=>({...o,pointName:place(o.pointName),label:orderState[o.status],date:o.originalTime?localTime(o.originalTime):''}))
      }
      if(seq===this.seq)this.setData({opening:false,loading:false,detail,orders})
    }catch(err){if(seq===this.seq)this.fail(err)}
  },
  select(e){
    if(this.data.writing)return
    const {field,id}=e.currentTarget.dataset
    this.setData({[field]:id,error:''})
    if(this.data.compose)evidence.save(this)
  },
  input(e){
    if(this.data.writing)return
    this.setData({[this.data.compose?'note':'reason']:e.detail.value,error:''})
    if(this.data.compose)evidence.save(this)
  },
  action(e){
    if(this.data.writing)return
    const action=e.currentTarget.dataset.action
    this.setData({action,actionTitle:titles[action],reason:'',orderId:'',error:''})
  },
  async preview(e){
    if(this.data.previewing||!(/^[1-9][0-9]*$/).test(e.currentTarget.dataset.id))return
    const id=e.currentTarget.dataset.id,seq=this.seq
    this.setData({previewing:id})
    try{await previewPhoto(id,this.session,()=>seq===this.seq)}
    catch(err){if(seq===this.seq)this.fail(err)}
    finally{if(!this.gone)this.setData({previewing:''})}
  },
  photo:evidence.photo,
  previewLocal:evidence.previewLocal,
  discardForm:evidence.discardForm,
  async submit(){
    const {writing,uploading,loading,detail,action,orders,orderId,reason,compose,pointId,category,note,photos}=this.data
    if(writing||uploading||loading||!this.session)return
    const invalid=error=>this.setData({error})
    let route='/reports',body
    if(compose){
      if(!pointId||!category||!note.trim())return invalid('请选择点位、隐患类型并填写现场说明')
      if(!photos.length||photos.some(p=>!p.fileId||Date.parse(p.expiresAt)<=Date.now()))
        return invalid('请至少上传一张照片，移除过期照片或重试失败项')
      body={pointId,category,note:note.trim(),fileIds:photos.map(p=>p.fileId)}
    }else{
      if(!detail||!detail.actions.includes(action))return
      body={version:detail.version}
      route+='/'+detail.id+'/'+action
      if(action!=='accept'){
        if(!reason.trim())return invalid('请填写原因')
        body.reason=reason.trim()
      }
      if(action==='link'){
        const selected=orders.find(o=>o.id===orderId)
        if(!selected)return invalid('请选择要关联的工单')
        Object.assign(body,{orderId,orderVersion:selected.version})
      }
    }
    const payload=route+JSON.stringify(body)
    if(this.pending?.payload!==payload)this.pending={payload,requestId:'report-'+key()}
    const draft=compose&&this.formKey,attempt=this.pending.requestId
    // A report has no server version. Persist the retry key before it can be created.
    if(draft&&!evidence.save(this))return invalid('未能保存上报请求号，本次未发送。请清理本机空间后重试')
    this.setData({writing:true,error:''})
    try{
      const result=await request(route,this.session,{...body,requestId:this.pending.requestId},detail)
      if(draft){
        evidence.clear(draft,attempt)
        this.formKey=null
      }
      if(this.gone)return
      if(this.data.embedded)this.triggerEvent?.('changed')
      this.pending=null
      this.newReport=false
      const notice=compose?'已收到上报 #'+result.id:action==='accept'?'已创建工单 '+result.code:
        action==='link'?'已关联工单':action==='withdraw'?'已撤回上报':'已标记为未受理'
      feedback.success(this,notice)
      this.setData({writing:false,noticeConfirmed:true,notice,...(compose?{formState:'',note:'',category:'',pointId:'',photos:[]}:{} )})
      await this.list()
    }catch(err){
      if(this.gone)return
      this.fail(err)
      if(err.statusCode===409&&!compose){
        this.setData({noticeConfirmed:false,notice:err.message})
        await this.list()
      }
    }
  }
})
