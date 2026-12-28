// Callers pass a fixed operation name. Never forward raw wx errors, URLs or payloads.
const recent=new Map()
function category(error){
  const status=error?.statusCode
  if(Number.isInteger(status)&&status>=400&&status<=599)return 'HTTP '+status
  const message=error?.errMsg||error?.message
  if(typeof message==='string'){
    if(/quota|storage limit|no space|空间不足/i.test(message))return 'storage-full'
    if(/timeout|timed out|超时/i.test(message))return 'timeout'
    if(/permission|access denied|权限/i.test(message))return 'permission'
  }
  if(error instanceof SyntaxError)return 'invalid-format'
  if(error instanceof TypeError)return 'type-error'
  return 'failed'
}
function warn(operation,error){
  const kind=category(error)
  const now=Date.now(),last=recent.get(operation)
  // Repeated keystrokes and batched checks should not flood the console.
  if(last?.kind===kind&&now>=last.at&&now-last.at<10000)return
  recent.set(operation,{kind,at:now})
  console.warn('[CampusGuard]',operation,kind)
}
module.exports=warn
