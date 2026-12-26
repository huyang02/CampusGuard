const orders=[['unassigned','待派单'],['assigned','待整改'],['review','待复查'],['closed','已关闭']]
const reports=[['pending','待受理'],['handling','处理中'],['resolved','已处理']]

// Align place values from the right so a carry only moves the changed digits.
function digits(value,previous=0){
  const before=String(previous),now=String(value)
  return Array.from(now,(digit,index)=>{
    const place=now.length-1-index
    const from=before[before.length-1-place]||'0'
    return {place,digit,from,move:from===digit?'':value<previous?'fall':'climb'}
  })
}
function meter(title,unit,done,total,rows,previous){
  const prior=previous?.title===title?previous:null
  const counters=rows.map((row,index)=>({...row,digits:digits(row.count,prior?.rows[index]?.count)}))
  const ratio=total?done/total:0
  const complete=total>0&&done===total
  return {
    title,unit,done,total,rows:counters,digits:digits(done,prior?.done),
    percent:complete?100:Math.min(99,Math.round(ratio*100)),
    lit:complete?48:Math.min(47,Math.round(ratio*48)),
    status:!total?'暂无有效记录':done===total?'全部完成':'剩余 '+(total-done)+' '+unit
  }
}

module.exports=function dashboard(profile,overview,tasks,previous){
  if(!profile.managed&&profile.inspector){
    const shifts=tasks.filter(t=>t.status!=='cancelled')
    const done=shifts.reduce((sum,t)=>sum+t.checked,0)
    const total=shifts.reduce((sum,t)=>sum+t.total,0)
    return meter('本人巡检 · 点位进度','处',done,total,[
      {label:'当日班次',count:shifts.length},
      {label:'剩余点位',count:total-done},
      {label:'完成班次',count:shifts.filter(t=>t.status==='completed').length}
    ],previous)
  }
  const role=profile.managed?'admin':profile.worker?'worker':profile.student?'student':''
  if(!role||!overview)return null
  const counts=overview[role]||{}
  const student=role==='student'
  const stages=student?reports:role==='worker'?orders.slice(1):orders
  const rows=stages.map(([key,label])=>({label,count:counts[key]||0}))
  const total=rows.reduce((sum,row)=>sum+row.count,0)
  const title=student?'随手拍 · 处理进度':role==='admin'?'辖区工单 · 关闭进度':'我的工单 · 关闭进度'
  return meter(title,student?'条':'单',rows[rows.length-1].count,total,rows,previous)
}
