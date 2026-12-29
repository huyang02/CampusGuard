const {copyDemo}=require('../../utils/order-summary')
const api=require('../../api/inspection')
const ui=require('../../utils/ui')
const live=require('../../api/live')
const gestures=require('../../utils/page-navigation')
const navigation=require('./navigation')
Page({
  ...live,
  ...gestures,
  ...navigation,
  data:{
    ...live.initialData(),live:false,copiedOrderId:'',
    roles:api.roles,tab:0,filter:0,ticks:Array.from({length:48},(_,i)=>i),choosing:false,error:''
  },
  onLoad(q){
    if(q.mode==='live'){
      if(/^[1-9][0-9]{0,18}$/.test(q.reminder||'')){
        this.reminderId=q.reminder
        this.lastReminder=q.reminder
      }
      return this.startLive(q.apiOrigin,q.phoneOrigin,!!this.reminderId)
    }
    this.setData({tab:Number(q.tab)||0})
  },
  onShow(){
    if(!this.data.live)return this.refresh()
    this.watchSession()
    const entered=wx.getEnterOptionsSync?.().query?.reminder
    // A failed lookup keeps its ID. A completed or denied lookup must not reopen on show.
    if(entered&&(entered!==this.lastReminder||entered===this.reminderId)&&/^[1-9][0-9]{0,18}$/.test(entered)){
      this.lastReminder=this.reminderId=entered
      return this.followReminder()
    }
    if(this.data.inboxOpen&&!this.data.workTarget)return this.refreshInbox()
  },
  refresh(enter=false){
    const d=new Date()
    const info=api.dashboard()
    const total=info.orders.length
    const percent=info.role==='inspect'?info.count/3:total?info.closed/total:0
    this.setData({...info,person:info.person||{name:'',title:''},next:info.next||{},total,
      choosing:!info.role||(!enter&&this.data.choosing),
      tab:enter?0:this.data.tab,filter:enter?0:this.data.filter,
      percent:Math.round(100*percent),lit:Math.round(48*percent),
      date:(d.getMonth()+1)+' 月 '+d.getDate()+' 日 星期'+'日一二三四五六'[d.getDay()]})
    this.filterOrders()
  },
  filterOrders(){
    const {orders,filter}=this.data
    this.setData({shown:orders.filter(o=>!filter||(filter===1?o.stage!==3:o.stage===3))})
  },
  filter(e){ this.setData({filter:Number(e.currentTarget.dataset.idx)});this.filterOrders() },
  choose(e){
    ui.run(this,()=>{
      if(e.currentTarget.dataset.id==='sample') api.sample()
      else api.select(e.currentTarget.dataset.id)
      this.refresh(true)
      wx.pageScrollTo({scrollTop:0,duration:0})
    })
  },
  changeRole(){this.setData({choosing:true,error:''});wx.pageScrollTo({scrollTop:0,duration:0})},
  switchTab(e){
    const tab=Number(e.currentTarget.dataset.tab)
    this.setData({tab,filter:0,error:''})
    this.filterOrders()
    wx.pageScrollTo({scrollTop:0,duration:0})
  },
  start(){if(this.data.complete) ui.open('result',2);else ui.open('inspection',this.data.next.id)},
  point(e){
    const id=Number(e.currentTarget.dataset.id)
    ui.open(this.data.route[id].done?'result':'inspection',id)
  },
  copyOrder(e){
    if(!this.data.live)copyDemo(this,this.data.orders.find(o=>o.id===e.currentTarget.dataset.id))
  },
  order(e){ui.open('order',e.currentTarget.dataset.id)},
  report(){ui.open('report')},
  markAll(){api.markRead();this.refresh()},
  reset(){
    wx.showModal({title:'重置演示？',content:'删除本机这版演示的巡检记录、工单、消息和草稿。',success:r=>{
      if(r.confirm){api.reset();ui.home()}
    }})
  }
})
