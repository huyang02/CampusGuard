const {place}=require('./campus')
const {rowPatch}=require('./list-page')
const labels={
  dueTasks:'到期班次',completedTasks:'已完成班次',onTimeTasks:'按期完成班次',
  missedPoints:'漏巡点位',outstandingPoints:'尚未补巡',
  validOrders:'有效工单',closedOrders:'已关闭工单',overdueOrders:'逾期未结',unassignedOrders:'尚未派单'
}
const percent=(n,d)=>d?(100*n/d).toFixed(1)+'%':'暂无数据'
const beijing=ms=>new Date(ms+28800000).toISOString()
const query=s=>'areaId='+s.area.id+'&from='+s.from+'&to='+s.to
function summary(result){
  const rows=Object.keys(labels).map(key=>({key,label:labels[key],count:result[key]}))
  const {dueTasks,completedTasks,onTimeTasks,validOrders,closedOrders}=result
  const rates=[['任务完成率',completedTasks,dueTasks,'completedTasks'],
    ['按期完成率',onTimeTasks,dueTasks,'onTimeTasks'],['工单关闭率',closedOrders,validOrders,'closedOrders']]
    .map(([label,n,d,key])=>({label,key,value:percent(n,d),n,d}))
  return {rates,tasks:rows.slice(0,5),orders:rows.slice(5),
    asOf:result.asOf,stamp:beijing(Date.parse(result.asOf)).slice(0,19).replace('T',' ')}
}
const reset={busy:true,error:'',metric:'',rows:[],page:0,total:0}
const top=()=>wx.pageScrollTo({scrollTop:0,duration:0})

module.exports=request=>({
  openStats(){
    if(!this.data.managed||this.data.busy||!this.session)return
    const date=this.data.liveDate
    this.setData({stats:{areas:[],area:null,from:date,to:date,...reset,busy:false}})
    top()
    return this.loadStats()
  },
  closeStats(){
    this.statsSeq++
    this.setData({stats:null})
    top()
    if(!this.session)return this.loadLive()
  },
  statsFailure(error){
    if([401,403].includes(error.statusCode)){
      this.session=null
      this.setData({stats:null,detail:null,tasks:[],liveName:'',liveError:error.message})
      return
    }
    this.setData({'stats.busy':false,'stats.error':error.message})
  },
  async loadStats(change={}){
    const previous=this.data.stats
    if(!previous||previous.busy||!this.session)return
    const seq=this.statsSeq=(this.statsSeq||0)+1
    const stats={...previous,...change,...reset,report:null}
    this.setData({stats})
    try{
      if(!stats.areas.length){
        const areas=[]
        for(let page=1;;page++){
          const group=await request('/areas?size=100&page='+page,this.session)
          if(seq!==this.statsSeq)return
          areas.push(...group.items.map(a=>({...a,name:place(a.name)})))
          if(!group.items.length||areas.length>=group.total)break
        }
        if(!areas.length)throw new Error('当前暂无可统计的辖区')
        const names=new Map(areas.map(a=>[a.id,a.name]))
        stats.areas=areas.map(a=>({...a,title:(names.has(a.parentId)?names.get(a.parentId)+' · ':'')+a.name}))
        stats.area=stats.areas[0]
        this.setData({stats})
      }
      const result=await request('/statistics/overview?'+query(stats),this.session)
      if(seq===this.statsSeq)this.setData({stats:{...stats,report:summary(result),busy:false}})
    }catch(err){if(seq===this.statsSeq)this.statsFailure(err)}
  },
  statsFilter(e){
    const s=this.data.stats
    if(!s||s.busy)return
    const field=e.currentTarget.dataset.field,value=e.detail.value
    if(field==='area')return this.loadStats({area:s.areas[Number(value)]})
    if(field==='from')return this.loadStats({from:value,to:value>s.to?value:s.to})
    return this.loadStats({to:value,from:value<s.from?value:s.from})
  },
  statsRange(e){
    const now=Date.now(),days=Number(e.currentTarget.dataset.days)
    return this.loadStats({from:beijing(now-(days-1)*86400000).slice(0,10),to:beijing(now).slice(0,10)})
  },
  statsRefresh(){return this.loadStats()},
  statsMetric(e){return this.loadStatsRows(e.currentTarget.dataset.key,1)},
  statsMore(){return this.loadStatsRows(this.data.stats.metric,this.data.stats.page+1)},
  statsBack(){
    this.statsSeq++
    this.setData({stats:{...this.data.stats,...reset,busy:false}})
    top()
  },
  async loadStatsRows(metric,page){
    const s=this.data.stats
    if(!s?.report||s.busy||!labels[metric])return
    const seq=++this.statsSeq
    const append=page>1
    if(append)this.setData({'stats.busy':true,'stats.error':''})
    else{
      this.setData({stats:{...s,...reset,metric,heading:labels[metric]}})
      top()
    }
    try{
      const result=await request('/statistics/details?'+query(s)+'&metric='+metric+
        '&asOf='+encodeURIComponent(s.report.asOf)+'&page='+page+'&size=20',this.session)
      if(seq!==this.statsSeq)return
      const expected=s.report.tasks.concat(s.report.orders).find(row=>row.key===metric).count
      if(result.total!==expected)throw new Error('记录已变化，请返回概览刷新后重试')
      const items=result.items.map(row=>({...row,label:place(row.label)}))
      if(!append)this.setData({stats:{...this.data.stats,busy:false,page,total:result.total,rows:items}})
      else this.setData({...rowPatch('stats.rows',s.rows,items,true,result.total),'stats.busy':false,'stats.page':page})
    }catch(err){if(seq===this.statsSeq)this.statsFailure(err)}
  },
  async statsRecord(e){
    const s=this.data.stats
    if(!s||s.busy)return
    const row=s.rows.find(r=>r.id===e.currentTarget.dataset.id)
    if(!row)return
    if(row.entity==='order'){
      return this.openWorkDetail('dispatch','managed',row.id)
    }
    const task=row.taskId||row.id
    this.setData({stats:null,detail:null})
    top()
    await this.loadLive(task)
    if(this.unloaded||this.data.detail?.id!==task)return
    this.statsReturn=s
    if(row.entity==='taskPoint'&&this.data.detail.points.some(p=>p.id===row.id)){
      await this.toggleStop({currentTarget:{dataset:{id:row.id}}})
      if(!this.unloaded&&this.data.detail)wx.pageScrollTo({selector:'#route-'+row.id,duration:0})
    }
  }
})
