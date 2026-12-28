const {reference}=require('./campus')
const warn=require('./diagnostics')
const rad=Math.PI/180
function coordinate(p){
  if(Number.isFinite(p?.latitude)&&Math.abs(p.latitude)<=90&&Number.isFinite(p.longitude)&&Math.abs(p.longitude)<=180)
    return {latitude:p.latitude,longitude:p.longitude}
}
function distance(a,b){
  const dy=(a.latitude-b.latitude)*rad,dx=(a.longitude-b.longitude)*rad
  const h=Math.sin(dy/2)**2+Math.sin(dx/2)**2*Math.cos(a.latitude*rad)*Math.cos(b.latitude*rad)
  return Math.round(12742000*Math.asin(Math.sqrt(Math.min(1,h))))
}
function marker(id,coords,content,color){
  return {...coords,id,iconPath:'/assets/point.png',width:24,height:24,callout:{content,color:'#ffffff',bgColor:color,display:'ALWAYS',padding:7,borderRadius:12,fontSize:12}}
}
function bounds(markers){
  return markers.length>1?markers.map(coordinate):[]
}
function routeMarker(id,pos,stops,numbers){
  const abnormal=stops.some(p=>p.abnormal||p.status==='blocked')
  const pending=stops.some(p=>p.status!=='inspected')
  const verified=stops.some(p=>p.status==='verified')
  const status=abnormal?'异常':verified?'已核验':pending?'待查':'已查'
  const label=numbers.length>3?numbers[0]+' 等 '+numbers.length+' 站':numbers.join('、')
  return marker(id,pos,status+' '+label,abnormal?'#b53d2e':verified?'#124c99':pending?'#854502':'#48515f')
}
// A status change cannot move a stop or alter the line joining the markers.
function markerPatch(detail,pointId){
  const index=detail.markers?.findIndex(m=>detail.markerStops?.[m.id]?.includes(pointId))
  if(index==null||index<0)return {}
  const current=detail.markers[index]
  const byId=new Map(detail.points.map(p=>[p.id,p]))
  const stops=detail.markerStops[current.id].map(id=>byId.get(id))
  const updated=routeMarker(current.id,coordinate(current),stops,stops.map(p=>p.routeNo))
  detail.markers[index]=updated
  return {['detail.markers['+index+']']:updated}
}
function routeMap(task){
  const fallback=reference(task.areaName)
  const markers=[],lines=[],points=task.points||[],markerStops={}
  const clusters=[]
  let prev
  points.forEach((p,i)=>{
    const pos=coordinate(p)
    if(pos){
      let cluster=clusters.find(m=>distance(m.pos,pos)<5)
      if(!cluster){
        cluster={pos,id:i+1,stops:[],numbers:[]}
        clusters.push(cluster)
      }
      cluster.stops.push(p)
      cluster.numbers.push(i+1)
      if(prev&&distance(prev,pos)>=5)lines.push({points:[prev,pos],color:'#11786b',width:3,dottedLine:true})
    }
    prev=pos
  })
  for(const {pos,id,stops,numbers} of clusters){
    markerStops[id]=stops.map(p=>p.id)
    markers.push(routeMarker(id,pos,stops,numbers))
  }
  const exact=markers.length>0
  if(!exact&&fallback)markers.push(marker(1,coordinate(fallback),'综合楼区域 · 参考','#116852'))
  const center=coordinate(markers[0])
  const missing=points.filter(p=>!coordinate(p)).length
  return {reference:exact?{...center,scale:18,name:points[markers[0].id-1].name}:fallback,
    markers,lines,markerStops,bounds:bounds(markers),mapTip:!exact?'综合楼区域参考点，楼内按下方顺序巡检。':
      (missing?missing+' 个未标定点位仅在列表显示。':'')+(lines.length?'虚线表示巡检顺序。':'')}
}
function reset(page){
  clearTimeout(page.fixExpiry)
  clearTimeout(page.fixTimer)
  page.fix=page.fixRequest=null
}
function capture(page,id){
  reset(page)
  const point=page.data.detail?.points.find(p=>p.id===id)
  const ref=coordinate(point)
  const after=point?.editable&&point.status==='verified'
  if(!ref||page.data.managed||!page.session||page.data.scanning||page.data.submitting||
    point.accuracy||(!point.canScan&&!after)||page.data.expanded!==id)return
  const seq=page.seq,token=page.session,request={version:point.version}
  page.fixRequest=request
  const finish=r=>{
    if(page.fixRequest!==request)return
    clearTimeout(page.fixTimer)
    page.fixRequest=null
    const active=()=>page.seq===seq&&!page.unloaded&&page.session===token&&page.data.expanded===id
    if(!active()||page.data.submitting||page.data.changeForm)return
    const pos=coordinate(r)
    const raw=r?.horizontalAccuracy>0?r.horizontalAccuracy:r?.accuracy
    if(!pos||!Number.isFinite(raw)||raw<=0||raw>100000)return
    const meters=distance(pos,ref)
    const fix=page.fix={id,version:request.version,seq,at:Date.now(),accuracy:Math.ceil(raw),meters}
    page.setData({fixPoint:id,fixHint:'距点位约 '+meters+' 米'})
    page.fixExpiry=setTimeout(()=>{
      if(!active()||page.fix!==fix)return
      page.fix=null
      page.setData({fixPoint:null,fixHint:''})
    },60000)
    page.fixExpiry.unref?.()
  }
  const failed=error=>{
    if(page.fixRequest!==request)return
    if(!/cancel|用户取消/i.test(error?.errMsg||''))warn('location.read',error)
    finish(null)
  }
  page.fixTimer=setTimeout(()=>failed({errMsg:'timeout'}),6000)
  page.fixTimer.unref?.()
  try{wx.getLocation({type:'gcj02',success:finish,fail:failed})}catch(error){failed(error)}
}
// A fix can arrive while the camera or verification request is open.
function verified(page,point){
  if(point.accuracy){reset(page);return}
  if(page.fixRequest)page.fixRequest.version=point.version
  if(page.fix?.id===point.id)page.fix.version=point.version
}
function evidence(page,point){
  const f=page.fix
  if(!f||page.seq!==f.seq||point.id!==f.id||point.version!==f.version||Date.now()-f.at>60000)return {}
  return {accuracy:f.accuracy,...(f.meters==null?{}:{distance:f.meters})}
}
module.exports={coordinate,distance,marker,bounds,routeMap,markerPatch,capture,verified,reset,evidence}
