const {place}=require('./campus')
const {routeMap}=require('./geo')
const drafts=require('./drafts')

function issue(item){
  if(!item.verdict)return '请选择正常或异常'
  if(item.verdict==='normal')return ''
  if(!item.note.trim())return '请说明异常位置和现场情况'
  if(item.uploading)return '照片上传中，请稍候'
  if(item.photos.some(p=>!p.fileId||Date.parse(p.expiresAt)<=Date.now()))return '请重试失败的照片或重新拍摄'
  if(item.photos.length<item.minAbnormalPhotos)return '请至少拍摄 '+item.minAbnormalPhotos+' 张照片'
  return ''
}
function updateChecks(point){
  let first
  point.missing=0
  for(const [index,item] of point.items.entries()){
    const message=issue(item)
    if(!message)continue
    point.missing++
    if(!first)first={index,message}
  }
  point.submitError=''
  return first
}
function presentRecord(point,{receipt,items},detail){
  const definitions=checklists.get(detail)?.get(point.id)||point.items
  const names=new Map(definitions.map(d=>[d.key,d.name]))
  const reports=new Map(receipt.reports.map(r=>[r.itemKey,r]))
  const pending=receipt.reports.filter(r=>!r.orderId).length
  const orders=receipt.reports.length-pending
  const summary=[orders?orders+' 张工单已创建':'',pending?pending+' 项上报已收到，待核实':''].filter(Boolean)
  return {
    summary:summary.join(' · ')||'全部正常',
    remaining:receipt.remaining,
    entries:items.map(i=>{
      const report=reports.get(i.key)
      return {key:i.key,name:names.get(i.key)||i.key,note:i.note||'',
        result:i.verdict==='abnormal'?'异常':'正常',
        fileIds:i.fileIds||[],
        evidence:report?'上报 #'+report.reportId+' · '+i.fileIds.length+' 张照片':''}
    })
  }
}
// Keep read-only checklists in the logic layer for this detail's lifetime.
// Draft recovery and version checks still run for every stop before display.
const checklists=new WeakMap()
function showTask(page,task,managed,confirmed){
  const layout=require('./route-layout')
  const detail=decorate(task)
  let expanded=null
  if(confirmed){
    const stop=detail.points.find(p=>p.id===confirmed.pointId)
    if(stop){
      if(stop.status!=='inspected'||stop.inspectionId!==confirmed.inspectionId)
        throw new Error('已收到实查回执，班次状态尚未同步，请刷新')
      stop.record=confirmed.record
      expanded=stop.id
    }
  }
  const definitions=new Map()
  detail.points=detail.points.map(p=>preparePoint(p,page,definitions))
  layout.arrange(detail,managed)
  if(expanded){
    const point=layout.reveal(detail,expanded)
    detail.nextStop=layout.nextStop(detail.points,point.routeNo)
  }
  page.setData({detail,expanded,busy:false})
  checklists.set(page.data.detail,definitions)
}
function openItems(detail,point){
  if(!point||point.inspectionId||point.items.length)return {}
  const pending=checklists.get(detail)
  const definitions=pending?.get(point.id)
  if(!definitions)return {}
  point.items=definitions.map(item=>blankItem(item,false))
  pending.delete(point.id)
  return {['detail.points['+detail.points.indexOf(point)+'].items']:point.items}
}
function blankItem(item,editable){
  return {...item,editable,photos:[],note:'',verdict:'',error:''}
}
function preparePoint(p,page,definitions){
  const cache=page.checks
  p.editable=(p.actions||[]).includes('fill')
  drafts.restore(page,p)
  if(p.draftReadFailed)p.editable=false
  if(['inspected','blocked'].includes(p.status))drafts.clearForm(drafts.blockKey(page,p.id))
  const editable=p.editable
  const key=p.id+':'+p.version
  const defer=definitions&&!editable&&!p.draftReadFailed
  if(defer)definitions.set(p.id,p.items)
  const items=defer?[]:p.items.map((item,index)=>{
    const old=editable&&cache[key]?.[index]
    if(old&&old.key===item.key){
      old.photos=old.photos.filter(photo=>{
        if(!photo.path&&photo.fileId&&Date.parse(photo.expiresAt)<=Date.now()){
          old.error='照片暂存已过期，请重新拍摄'
          return false
        }
        return true
      })
      for(const photo of old.photos){
        if(photo.fileId&&Date.parse(photo.expiresAt)<=Date.now()){
          delete photo.fileId
          photo.requestId='photo-'+Date.now()+'-'+index+'-'+Math.random()
          photo.error='暂存已过期'
        }
      }
      return old
    }
    return blankItem(item,editable)
  })
  if(editable)cache[key]=items
  const actions=p.draftReadFailed?[]:(p.actions||[])
  const operation=actions.find(a=>['block','transfer','makeup'].includes(a))||''
  const point={...p,operation,editable,items,itemCount:p.items.length,label:labels[p.status],canScan:actions.includes('verify')}
  if(editable)updateChecks(point)
  return point
}
const labels={pending:'待执行',in_progress:'进行中',completed:'已完成',cancelled:'已取消',
  inspected:'已实查',verified:'已核验',blocked:'无法进入',makeup:'待补巡'}
const shanghaiTime=value=>new Date(Date.parse(value)+8*3600000).toISOString()
function decorate(t){
  const start=shanghaiTime(t.startAt), end=shanghaiTime(t.dueAt)
  const tomorrow=start.slice(0,10)!==end.slice(0,10)
  const buildings=(t.buildingNames||[]).map(place)
  const coverage=buildings.length>3?buildings.slice(0,3).join('、')+' 等 '+buildings.length+' 栋':buildings.join('、')
  return {...t,buildingNames:buildings,...(t.points?routeMap(t):{}),coverage,routeName:place(t.routeName||''),label:t.overdue?'已逾期':labels[t.status],
    shift:({AM:'早班',PM:'晚班',NIGHT:'夜班'})[t.shiftKey]||t.shiftKey,
    place:place(t.areaName)||'区域 '+t.areaId,progress:t.total?100*t.checked/t.total:0,
    hours:start.slice(11,16)+' – '+(tomorrow?'次日 ':'')+end.slice(11,16)}
}

module.exports={updateChecks,presentRecord,preparePoint,showTask,openItems,labels,decorate}
