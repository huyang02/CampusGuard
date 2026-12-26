const {place}=require('./campus')

// The route number stays fixed when the list is grouped by building and floor.
function floorLevel(label){
  if(!label)return -Infinity
  const match=label.match(/(地下|B|-)?\s*(\d+|[一二三四五六七八九十两]+)/i)
  if(!match)return Infinity
  const digits='零一二三四五六七八九'
  const raw=match[2].replace('两','二')
  const [tens,ones]=raw.split('十')
  const n=/^\d+$/.test(raw)?Number(raw):(ones===undefined?digits.indexOf(tens):
    (tens?digits.indexOf(tens):1)*10+(ones?digits.indexOf(ones):0))
  return match[1]?-n:n
}
function available(p){
  return p.status!=='inspected'&&p.status!=='blocked'&&(p.canScan||p.editable)
}
function nextStop(points,after=0){
  const candidates=points.filter(available).sort((a,b)=>a.routeNo-b.routeNo)
  const next=candidates.find(p=>p.routeNo>after)||candidates[0]
  if(!next)return null
  const names=[next.building,next.floorName,next.name].filter(Boolean)
  return {id:next.id,number:next.routeNo,name:names.filter((name,i)=>!names.slice(i+1).some(n=>n.startsWith(name))).join(' · ')}
}
function arrange(detail,managed){
  const groups=new Map()
  detail.points.forEach((p,i)=>{
    const building=place(p.buildingName||'')
    const key='b'+(p.buildingId||'other')
    if(!groups.has(key))groups.set(key,[])
    Object.assign(p,{routeNo:i+1,building,groupKey:key})
    groups.get(key).push(p)
  })
  detail.nextStop=managed?null:nextStop(detail.points)
  detail.grouped=groups.size>1
  const first=detail.points.find(p=>p.id===detail.nextStop?.id)||
    detail.points.find(p=>p.status!=='inspected')||detail.points[0]
  detail.folded={}
  const ordered=[]
  for(const [key,rows] of groups){
    detail.folded[key]=detail.grouped&&first?.groupKey!==key
    rows.sort((a,b)=>floorLevel(a.floorName)-floorLevel(b.floorName)||a.routeNo-b.routeNo)
    const done=rows.filter(p=>p.status==='inspected').length
    rows.forEach((p,i)=>{
      p.groupStart=i===0&&detail.grouped
      if(p.groupStart)p.groupProgress=done+' / '+rows.length
      p.floorStart=!!p.floorName&&p.floorName!==rows[i-1]?.floorName
      ordered.push(p)
    })
  }
  detail.points=ordered
}
function selectBuilding(detail,key){
  for(const group of Object.keys(detail.folded))detail.folded[group]=group!==key
}
function reveal(detail,id){
  const point=detail?.points.find(p=>p.id===id)
  if(point&&detail.folded)selectBuilding(detail,point.groupKey)
  return point
}
module.exports={arrange,reveal,nextStop,selectBuilding}