const {reference}=require('./campus')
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
function routeMap(task){
  const fallback=reference(task.areaName)
  const markers=[],lines=[],points=task.points||[]
  let prev
  points.forEach((p,i)=>{
    const pos=coordinate(p)
    if(pos){
      const existing=markers.find(m=>distance(m,pos)<5)
      if(existing){
        existing.callout.content=existing.callout.content.length>16?existing.callout.content.split('…')[0]+'…':existing.callout.content+'、'+(i+1)
        if(p.status!=='inspected')existing.callout.bgColor='#21272e'
      }
      else markers.push(marker(i+1,pos,'站点 '+(i+1),p.status==='inspected'?'#11786b':'#21272e'))
      if(prev&&distance(prev,pos)>=5)lines.push({points:[prev,pos],color:'#11786b',width:3,dottedLine:true})
    }
    prev=pos
  })
  const exact=markers.length>0
  if(!exact&&fallback)markers.push(marker(1,coordinate(fallback),'综合楼区域 · 参考','#116852'))
  const center=coordinate(markers[0])
  const missing=points.filter(p=>!coordinate(p)).length
  return {reference:exact?{...center,scale:18,name:points[markers[0].id-1].name}:fallback,
    markers,lines,bounds:bounds(markers),mapTip:!exact?'综合楼区域参考点，楼内按下方顺序巡检。':
      (missing?missing+' 个未标定点位仅在列表显示。':'')+(lines.length?'虚线表示巡检顺序。':'')}
}
function capture(page,e){
  const id=e.currentTarget.dataset.id,point=page.data.detail?.points.find(p=>p.id===id)
  if(!point?.canScan||page.data.scanning)return
  const seq=page.seq,now=Date.now(),ref=coordinate(point)
  page.fix=null
  page.setData({fixPoint:id,fixHint:'正在定位，也可以直接扫码'})
  const finish=r=>{
    if(page.seq!==seq||page.unloaded||page.data.fixPoint!==id||page.data.scanning||page.fixRequest!==now)return
    page.fixRequest=null
    const pos=coordinate(r)
    const raw=r?.horizontalAccuracy>0?r.horizontalAccuracy:r?.accuracy
    if(!pos||!Number.isFinite(raw)||raw<=0||raw>100000){
      page.setData({fixHint:'未取得有效定位，仍可直接扫码'})
      return
    }
    const accuracy=Math.ceil(raw),meters=ref?distance(pos,ref):null
    page.fix={id,version:point.version,seq,at:Date.now(),accuracy,meters}
    page.setData({fixHint:(ref?'距点位约 '+meters+' 米':'点位未标定')+' · 定位精度约 '+accuracy+' 米'})
  }
  page.fixRequest=now
  const timer=setTimeout(()=>finish(null),6000)
  const end=r=>{clearTimeout(timer);finish(r)}
  try{wx.getLocation({type:'gcj02',success:end,fail:()=>end(null)})}catch{end(null)}
}
function evidence(page,point){
  const f=page.fix
  if(!f||page.seq!==f.seq||point.id!==f.id||point.version!==f.version||Date.now()-f.at>60000)return {}
  return {accuracy:f.accuracy,...(f.meters==null?{}:{distance:f.meters})}
}
module.exports={coordinate,distance,marker,bounds,routeMap,capture,evidence}
