const {request,upload,login,previewPhoto}=require('../../api/transport')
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
  return {...row,date:localTime(row.createdAt),type:kinds[row.category]||row.category,
    label:inbox&&row.status==='pending'?'待受理':progress[row.progress],
    canReview:inbox&&row.actions.includes('accept'),
    canWithdraw:!inbox&&row.actions.includes('withdraw')}
}
Page({
  data:{
    inbox:false,compose:false,student:false,waiting:true,loading:true,writing:false,
    error:'',notice:'',rows:[],detail:null,total:0,page:0,locations:[],pointId:'',
    kinds:Object.entries(kinds).map(([id,name])=>({id,name})),category:'',note:'',photos:[],
    action:'',actionTitle:'',reason:'',orders:[],orderId:'',previewing:'',uploading:false
  },
  onLoad(q){
    this.scope=q.scope==='inbox'?'inbox':'mine'
    this.newReport=q.scope==='new'
    this.seq=0
    this.setData({inbox:this.scope==='inbox'})
    return this.start()
  },
  onUnload(){this.seq++;this.session=null;this.gone=true},
  async start(){
    const seq=++this.seq
    this.setData({loading:true,error:''})
    try{
      const token=await login()
      const me=await request('/me',token)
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
      return this.list()
    }catch(err){if(seq===this.seq)this.fail(err)}
  },
  fail(err){
    if(this.gone)return
    if([401,403].includes(err.statusCode)){
      this.session=null
      this.pending=null
      this.setData({rows:[],detail:null,compose:false,notice:'',locations:[],photos:[],note:'',pointId:'',reason:'',orders:[],action:''})
    }
    this.setData({loading:false,writing:false,error:err.message})
  },
  retry(){
    if(!this.session)return this.start()
    if(this.data.compose)return this.compose()
    return this.list()
  },
  async list(append=false){
    if(!this.session)return this.start()
    const seq=++this.seq
    const {inbox,waiting}=this.data
    const page=append?this.data.page+1:1
    this.setData({loading:true,compose:false,error:'',detail:null,action:'',orders:[],...(!append?{rows:[],page:0,total:0}:{})})
    try{
      const result=await request('/reports?scope='+this.scope+'&page='+page+'&size=20'+(inbox&&waiting?'&status=pending':''),this.session)
      if(seq!==this.seq)return
      const rows=result.items.map(row=>decorate(row,inbox))
      this.setData({loading:false,page,rows:append?this.data.rows.concat(rows):rows,total:result.total})
    }catch(err){if(seq===this.seq)this.fail(err)}
  },
  more(){if(!this.data.loading)return this.list(true)},
  back(){
    if(this.data.uploading||this.data.writing)return
    this.newReport=false
    return this.list()
  },
  filter(e){
    if(this.data.loading)return
    this.setData({waiting:e.currentTarget.dataset.mode==='pending',notice:''})
    return this.list()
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
      const locations=await this.all('/points?scope=report')
      if(seq===this.seq)this.setData({loading:false,locations,pointId:locations.some(p=>p.id===this.data.pointId)?this.data.pointId:''})
    }catch(err){if(seq===this.seq)this.fail(err)}
  },
  async open(e){
    if(this.data.loading)return
    const seq=++this.seq
    const id=e.currentTarget.dataset.id
    this.setData({loading:true,notice:'',error:'',orders:[],action:'',reason:'',orderId:''})
    try{
      const row=await request('/reports/'+id,this.session)
      if(seq!==this.seq)return
      const detail=decorate(row,this.data.inbox)
      let orders=[]
      if(detail.canReview){
        orders=await this.all('/orders?openOnly=true&pointId='+row.pointId+'&category='+encodeURIComponent(row.category))
        orders=orders.map(o=>({...o,label:orderState[o.status],date:o.originalTime?localTime(o.originalTime):''}))
      }
      if(seq===this.seq)this.setData({loading:false,detail,orders})
    }catch(err){if(seq===this.seq)this.fail(err)}
  },
  select(e){
    if(this.data.writing)return
    const {field,id}=e.currentTarget.dataset
    this.setData({[field]:id,error:''})
  },
  input(e){
    if(!this.data.writing)this.setData({[this.data.compose?'note':'reason']:e.detail.value,error:''})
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
  async photo(e){
    if(this.data.uploading||this.data.writing)return
    const {id,remove}=e.currentTarget.dataset
    const photos=this.data.photos
    let photo=photos.find(p=>p.requestId===id)
    if(remove){this.setData({photos:photos.filter(p=>p!==photo),error:''});return}
    this.setData({uploading:true,error:''})
    try{
      if(!photo){
        if(photos.length>=6)return
        const file=await new Promise((resolve,reject)=>wx.chooseMedia({
          count:1,mediaType:['image'],sourceType:['camera','album'],sizeType:['compressed'],
          success:r=>resolve(r.tempFiles[0]),
          fail:r=>/cancel/i.test(r.errMsg||'')?resolve(null):reject(new Error('请检查照片权限'))
        }))
        if(!file||this.gone)return
        if(file.size>5242880)throw new Error('照片超过 5 MB，请重新选择')
        photo={requestId:'report-photo-'+key(),path:file.tempFilePath}
        photos.push(photo)
      }
      photo.failed=false
      this.setData({photos})
      Object.assign(photo,await upload(this.session,photo))
    }catch(err){
      if(photo)photo.failed=true
      this.fail(err)
    }finally{
      if(!this.gone)this.setData({uploading:false,photos:this.session?photos:[]})
    }
  },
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
    this.setData({writing:true,error:''})
    try{
      const result=await request(route,this.session,{...body,requestId:this.pending.requestId})
      if(this.gone)return
      this.pending=null
      this.newReport=false
      const notice=compose?'已收到上报 #'+result.id:action==='accept'?'已创建工单 '+result.code:
        action==='link'?'已关联工单':action==='withdraw'?'已撤回上报':'已标记为未受理'
      this.setData({writing:false,notice,...(compose?{note:'',category:'',pointId:'',photos:[]}:{} )})
      await this.list()
    }catch(err){
      if(this.gone)return
      this.fail(err)
      if(err.statusCode===409&&!compose){
        this.setData({notice:err.message})
        await this.list()
      }
    }
  }
})
