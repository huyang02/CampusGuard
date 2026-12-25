const {place,reference}=require('./campus')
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
  point.missing=point.items.filter(i=>issue(i)).length
  point.submitError=''
}
function presentRecord(point,{receipt,items}){
  const pending=receipt.reports.filter(r=>!r.orderId).length
  const orders=receipt.reports.length-pending
  const summary=[orders?orders+' 张工单已创建':'',pending?pending+' 项上报已收到，待核实':''].filter(Boolean)
  return {
    summary:summary.join(' · ')||'全部正常',
    remaining:receipt.remaining,
    entries:items.map(i=>{
      const definition=point.items.find(d=>d.key===i.key)
      const report=receipt.reports.find(r=>r.itemKey===i.key)
      return {key:i.key,name:definition?.name||i.key,note:i.note||'',
        result:i.verdict==='abnormal'?'异常':'正常',
        fileIds:i.fileIds||[],
        evidence:report?'上报 #'+report.reportId+' · '+i.fileIds.length+' 张照片':''}
    })
  }
}
function preparePoint(p,page){
  const cache=page.checks
  const editable=(p.actions||[]).includes('fill')
  p.editable=editable
  drafts.restore(page,p)
  const key=p.id+':'+p.version
  const items=p.items.map((item,index)=>{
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
    return {...item,editable,photos:[],note:'',verdict:'',error:''}
  })
  if(editable)cache[key]=items
  const operation=(p.actions||[]).find(a=>['block','transfer','makeup'].includes(a))||''
  const point={...p,operation,editable,items,label:labels[p.status],canScan:(p.actions||[]).includes('verify')}
  if(editable)updateChecks(point)
  return point
}
const labels={pending:'待执行',in_progress:'进行中',completed:'已完成',cancelled:'已取消',
  inspected:'已实查',verified:'已核验',blocked:'无法进入',makeup:'待补巡'}
const shanghaiTime=value=>new Date(Date.parse(value)+8*3600000).toISOString()
function decorate(t){
  const start=shanghaiTime(t.startAt), end=shanghaiTime(t.dueAt)
  const tomorrow=start.slice(0,10)!==end.slice(0,10)
  const ref=reference(t.areaName)
  const circles=ref?[{latitude:ref.latitude,longitude:ref.longitude,radius:10,color:'#11786b',fillColor:'#11786b44',strokeWidth:2}]:[]
  return {...t,label:t.overdue?'已逾期':labels[t.status],
    shift:({AM:'早班',PM:'晚班',NIGHT:'夜班'})[t.shiftKey]||t.shiftKey,
    reference:ref,circles,place:place(t.areaName)||'区域 '+t.areaId,progress:t.total?100*t.checked/t.total:0,
    hours:start.slice(11,16)+' – '+(tomorrow?'次日 ':'')+end.slice(11,16)}
}

module.exports={issue,updateChecks,presentRecord,preparePoint,labels,decorate}
