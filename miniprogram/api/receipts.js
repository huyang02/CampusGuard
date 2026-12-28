// Match confirmations to the operation before discarding any local evidence.
const id=value=>typeof value==='string'&&/^[1-9]\d{0,19}$/.test(value)
const timestamp=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}T/.test(value)&&Number.isFinite(Date.parse(value))
const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value)

function inspection(stop,input,result){
  if(!id(result.inspectionId)||result.taskPointId!==stop||!timestamp(result.submittedAt)||
      !Number.isSafeInteger(result.remaining)||result.remaining<0||!Array.isArray(result.reports))return false
  if(!Array.isArray(input.items))return false
  const keys=new Set(input.items.filter(i=>i.verdict==='abnormal').map(i=>i.key))
  const reports=new Set()
  for(const row of result.reports){
    if(!object(row)||!keys.delete(row.itemKey)||!id(row.reportId)||reports.has(row.reportId)||
        (row.orderId!==undefined&&!id(row.orderId)))return false
    reports.add(row.reportId)
  }
  return keys.size===0
}

function valid(route,input,result,detail){
  if(route==='/bindings/organizations')return Array.isArray(result)
  if(!object(result))return false
  if(route==='/sessions/status')return typeof result.pending==='boolean'
  if(route==='/sessions/revoke-others')return result.revoked===true
  if(route==='/accounts/reset-code')return typeof result.code==='string'&&/^\d{10}$/.test(result.code)
  if(!input)return true
  const [,resource,target,action]=route.split('/')
  const next=Number.isSafeInteger(input.version)&&result.version===input.version+1
  const changed=(key,...states)=>next&&id(result.eventId)&&result.id===key&&states.includes(result.status)
  if(resource==='task-points'){
    if(action==='submit')return inspection(target,input,result)
    if(action==='verify')return next&&result.id===target&&result.status==='verified'&&
      Array.isArray(result.actions)&&result.actions.includes('fill')&&Array.isArray(result.items)&&
      result.items.length>0&&result.items.every(i=>object(i)&&typeof i.key==='string'&&i.key)
    if(action==='transfer')return changed(target,'pending','makeup')
    if(action==='block')return changed(target,'blocked')
    if(action==='makeup')return changed(target,'makeup')
  }
  if(resource==='reports'){
    if(!target)return id(result.id)&&result.status==='pending'&&result.pointId===input.pointId&&
      result.category===input.category&&result.note===input.note&&Array.isArray(result.fileIds)&&
      Array.isArray(input.fileIds)&&result.fileIds.length===input.fileIds.length&&input.fileIds.every(file=>result.fileIds.includes(file))
    if(action==='accept')return id(result.id)&&result.status==='unassigned'&&result.pointId===detail?.pointId&&
      result.category===detail?.category&&typeof result.code==='string'&&!!result.code.trim()
    if(action==='link')return changed(target,'linked')
    if(action==='withdraw')return changed(target,'withdrawn')
    if(action==='reject')return changed(target,'invalid')
  }
  if(resource==='orders'){
    if(action==='rounds')return next&&result.orderId===target&&id(result.roundId)&&
      Number.isSafeInteger(result.roundNo)&&result.roundNo>0
    if(action==='assign'||action==='transfer')return changed(target,'assigned')
    if(action==='merge'||action==='void')return changed(target,'void')
  }
  if(resource==='rounds'&&action==='review')
    return changed(detail?.id,input.review?.decision==='approve'?'closed':'assigned')
  return true
}
function photo(result){
  return object(result)&&id(result.fileId)&&result.status==='ready'&&
    timestamp(result.expiresAt)&&Date.parse(result.expiresAt)>Date.now()
}
module.exports={valid,photo}
