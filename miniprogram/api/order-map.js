const {location,reference}=require('./campus')
const geo=require('./geo')
const {request}=require('./transport')

function presentation(result){
  const points=result.items.map(item=>({...item,...location(item.pointName)}))
  const groups=[]
  for(const item of points){
    const exact=geo.coordinate(item)
    const pos=exact||geo.coordinate(reference(item.building))
    item.geoLabel=exact?'已标定':pos?'区域参考':'未定位'
    if(!pos)continue
    let group=groups.find(g=>geo.distance(g.pos,pos)<10)
    if(!group){
      group={id:groups.length+1,pos,count:0,late:0,approx:false}
      groups.push(group)
    }
    group.approx=group.approx||!exact
    group.count+=item.openCount
    group.late+=item.overdueCount
    item.marker=group.id
  }
  const markers=groups.map(g=>geo.marker(g.id,g.pos,(g.approx?'区域 · ':'')+g.count+' 单'+(g.late?' · 逾期 '+g.late:''),
    g.late?'#c62737':'#a55308'))
  return {total:points.reduce((n,p)=>n+p.openCount,0),overdue:points.reduce((n,p)=>n+p.overdueCount,0),
    nativeMissing:points.reduce((n,p)=>n+(p.marker?0:p.openCount),0),selected:0,
    center:geo.coordinate(markers[0])||null,markers,bounds:geo.bounds(markers),
    approx:groups.some(g=>g.approx),points}
}
const actions={
  switchOrderView(){
    if(this.data.mapView)return this.exitOrderMap()
    if(!this.session||this.data.loading)return
    return this.showOrderMap()
  },
  planFailed(){this.setData({planUnavailable:true})},
  refreshOrders(){return this.data.mapPoint?this.list():this.back()},
  async showOrderMap(){
    if(this.data.writing||this.data.uploading||!this.session)return
    const seq=++this.seq
    this.finishListFade()
    this.setData({mapView:true,orderMap:null,mapPoint:null,planUnavailable:false,loading:true,opening:false,detail:null,
      rows:[],operation:'',retiring:'',editing:false,selecting:false,error:'',notice:'',fading:false,photos:[],reason:''})
    wx.pageScrollTo({scrollTop:0,duration:0})
    try{
      const result=await request('/orders/map?scope='+this.scope,this.session)
      if(seq!==this.seq)return
      this.mapResult=result
      this.setData({loading:false,orderMap:presentation(result)})
    }catch(err){if(seq===this.seq)this.fail(err)}
  },
  choosePin(e){
    const id=Number(e.detail?.markerId??e.markerId??0)
    const orderMap=presentation(this.mapResult)
    if(id&&id!==this.data.orderMap.selected&&orderMap.markers.some(m=>m.id===id)){
      orderMap.selected=id
      orderMap.points=orderMap.points.filter(p=>p.marker===id)
    }
    this.setData({orderMap},()=>wx.pageScrollTo({scrollTop:orderMap.selected?Math.round((wx.getWindowInfo?.().windowWidth||375)*0.39):0,duration:180}))
  },
  inspectOrders(e){
    if(this.data.loading)return
    const point=this.data.orderMap.points.find(p=>p.pointId===e.currentTarget.dataset.id)
    if(!point)return
    this.setData({mapPoint:point})
    wx.pageScrollTo({scrollTop:0,duration:0})
    return this.list()
  },
  exitOrderMap(){
    this.mapResult=null
    this.setData({mapView:false,orderMap:null,mapPoint:null})
    return this.back()
  }
}
module.exports={actions,presentation}
