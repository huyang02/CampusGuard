const drafts=require('./drafts')
const warn=require('./diagnostics')
const {decorate,openItems}=require('./task-model')
const {request}=require('./transport')
const dateOf=ms=>new Date(ms+28800000).toISOString().slice(0,10)
const shift=(date,n)=>dateOf(Date.parse(date+'T00:00:00Z')+n*86400000)
function submissionState(row,task){
  const point=task?.points?.find(p=>p.id===row.stop)
  if(!point)return '无法核对'
  if(point.status==='inspected')return '已实查'
  if(point.status==='blocked')return '已登记无法进入'
  if(point.version!==row.version)return '点位已变化'
  return '暂未查到'
}
const top=()=>wx.pageScrollTo({scrollTop:0,duration:0})

module.exports={
  openPersonal(e){
    if(!this.data.inspector||!this.session||this.data.busy)return
    const tab=e.currentTarget.dataset.tab
    if(!this.data.personal)this.profileScroll=this.scrollTop||0
    const to=dateOf(Date.now())
    this.setData({personal:{tab,to,from:shift(to,-6),page:1,rows:[],total:0,loading:false,error:'',previousManaged:this.data.managed}})
    top()
    return this.loadPersonal()
  },
  closePersonal(){
    const panel=this.data.personal
    if(!panel||this.data.busy)return
    this.personalSeq=(this.personalSeq||0)+1
    this.liveTaskId=null
    this.setData({personal:null,liveTab:3,managed:panel.previousManaged,liveError:'',detail:null,expanded:null},
      ()=>wx.pageScrollTo({scrollTop:this.profileScroll||0,duration:0}))
  },
  movePersonal(e){
    const panel=this.data.personal
    if(!panel||panel.loading)return
    const {days,page}=e.currentTarget.dataset
    const to=days?shift(panel.to,Number(days)):e.detail?.value||panel.to
    const target=page?panel.page+Number(page):1
    if(target<1)return
    this.setData({personal:{...panel,to,from:shift(to,-6),page:target}})
    return this.loadPersonal()
  },
  async loadPersonal(){
    const panel=this.data.personal
    if(!panel||!this.session||!this.data.inspector)return
    const seq=this.personalSeq=(this.personalSeq||0)+1,token=this.session
    const active=()=>this.personalSeq===seq&&this.session===token&&this.data.personal&&!this.unloaded
    if(panel.tab==='drafts'){
      if(panel.error)drafts.retryArchives(this)
      const {rows,error}=drafts.list(this)
      return this.setData({personal:{...panel,rows,total:rows.length,error,loading:false,hasPending:rows.some(r=>r.awaiting),editing:!!panel.editing&&rows.length>0}})
    }
    this.setData({personal:{...panel,rows:[],total:0,loading:true,error:''}})
    try{
      const result=await request('/tasks?scope=mine&from='+panel.from+'&to='+panel.to+'&size=10&page='+panel.page,token)
      if(!active())return
      const rows=result.items.map(t=>({...decorate(t),rowKey:t.id}))
      this.setData({personal:{...panel,loading:false,rows,total:result.total,error:''}})
    }catch(err){
      if(!active())return
      if([401,403].includes(err.statusCode)){
        this.personalSeq++
        this.session=null
        this.setData({personal:null,liveTab:0,tasks:[],managed:panel.previousManaged})
        return this.loadLive()
      }
      this.setData({personal:{...panel,loading:false,rows:[],total:0,error:err.message}})
    }
  },
  async checkSubmissions(){
    const panel=this.data.personal
    if(panel?.tab!=='drafts'||panel.loading||panel.editing||this.data.busy||!this.session||!this.data.inspector)return
    const tasks=[...new Set(panel.rows.filter(r=>r.awaiting).map(r=>r.id))]
    if(!tasks.length)return
    const seq=this.personalSeq=(this.personalSeq||0)+1,token=this.session,owner=this.draftOwner
    const active=()=>this.personalSeq===seq&&this.session===token&&this.draftOwner===owner&&
      this.data.personal?.tab==='drafts'&&!this.unloaded
    this.setData({personal:{...panel,loading:true}})
    const results=new Map()
    // Read each shift once. Keep local evidence until the user opens the point.
    while(tasks.length&&active()){
      await Promise.all(tasks.splice(0,3).map(async id=>{
        try{
          const task=await request('/tasks/'+id,token)
          if(task.id===id)results.set(id,task)
        }catch(e){
          // An unconfirmed read must stay “无法核对”, never “暂未查到”.
          if(active())warn('draft.receipt.check',e)
        }
      }))
    }
    if(!active())return
    const rows=panel.rows.map(row=>row.awaiting?{...row,label:submissionState(row,results.get(row.id))}:row)
    this.setData({personal:{...panel,rows,loading:false}})
  },
  closeArchive(){this.setData({'personal.archive':null})},
  previewArchive(){
    const urls=this.data.personal?.archive?.urls
    if(this.session&&this.data.inspector&&urls?.length)wx.previewImage({urls,current:urls[0]})
  },
  manageDrafts(){
    const panel=this.data.personal
    if(!this.data.busy&&panel?.tab==='drafts'&&!panel.loading)this.setData({personal:{...panel,editing:!panel.editing}})
  },
  discardDraft(row,panel){
    const owner=this.draftOwner
    if(!owner||!this.session||!row.stop)return
    wx.showModal({title:'删除本机草稿？',content:row.name+(row.block?'「无法进入」':'「巡检检查项」')+' 的填写内容和未上传照片将从本机移除，已提交记录不受影响。',
      confirmText:'删除',confirmColor:'#b42318',success:result=>{
        if(!result.confirm||this.unloaded||this.draftOwner!==owner||this.data.personal?.tab!=='drafts'||!this.data.personal.editing)return
        const latest=drafts.list(this).rows.find(r=>r.rowKey===row.rowKey)
        if(!latest||latest.saved!==row.saved){
          wx.showToast({title:'草稿已变化，请重新核对',icon:'none'})
          return this.loadPersonal()
        }
        if(row.block){
          if(!drafts.clearForm(drafts.blockKey(this,row.stop)))return wx.showToast({title:'清理失败，请重试',icon:'none'})
          return this.loadPersonal()
        }
        if(!drafts.clear(this,{id:row.archived?row.rowKey:row.stop}))return wx.showToast({title:'清理失败，请重试',icon:'none'})
        if(row.archived)return this.loadPersonal()
        for(const cache of [this.checks,this.attempts]){
          for(const key of Object.keys(cache||{}))if(key.startsWith(row.stop+':'))delete cache[key]
        }
        if(this.pendingScan?.id===row.stop)this.pendingScan=null
        return this.loadPersonal()
      }})
  },
  async continuePersonal(e){
    const panel=this.data.personal
    if(!panel||this.data.busy||panel.loading)return
    const row=panel.rows[Number(e.currentTarget.dataset.index)]
    if(!row)return
    if(panel.editing)return this.discardDraft(row,panel)
    if(row.archived){
      const archive=drafts.archive(this,row)
      if(!archive)return wx.showToast({title:'无法打开本机副本',icon:'none'})
      this.setData({'personal.archive':archive},top)
      return
    }
    this.personalScroll=this.scrollTop||0
    this.setData({managed:false,liveError:''})
    await this.loadLive(row.id)
    if(!this.data.personal||this.unloaded)return
    const detail=this.data.detail
    if(detail?.id!==row.id||!this.data.inspector){
      this.setData({managed:panel.previousManaged,personal:{...panel,error:this.data.liveError||'当前岗位无法查看这条记录'}})
      return
    }
    const stop=require('./route-layout').reveal(detail,row.stop)
    this.setData({...openItems(detail,stop),'detail.folded':detail.folded,liveTab:0,expanded:stop?.id||null,scanError:'',mapOpen:false},
      ()=>stop?wx.pageScrollTo({selector:'#route-'+stop.id,duration:0}):top())
    if(stop?.inspectionId)return this.readRecord()
    if(stop&&!row.block)this.locateExpanded()
    if(row.block&&stop){
      if(stop.operation==='block'){
        await this.beginChange()
        if(this.data.changeForm?.photos.some(p=>p.localId))return this.resumeConnection()
      }else if(stop.status!=='blocked')wx.showToast({title:'当前点位无法登记',icon:'none'})
      return
    }
    if(stop?.editable&&!stop.provisional&&stop.items.some(i=>i.photos.some(p=>p.localId&&p.retryOnConnect)))
      return this.resumeConnection()
    if(row.stop&&!stop)wx.showToast({title:'点位已不在本人任务中',icon:'none'})
  },
  async returnPersonal(){
    const panel=this.data.personal
    this.liveTaskId=null
    this.seq++
    this.workDirty=true
    this.setData({liveTab:3,managed:panel.previousManaged,detail:null,expanded:null,changeForm:null,liveError:'',busy:false})
    await this.loadPersonal()
    if(this.data.personal)wx.pageScrollTo({scrollTop:this.personalScroll||0,duration:0})
  }
}
