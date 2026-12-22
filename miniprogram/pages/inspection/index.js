const api=require('../../api/inspection')
const ui=require('../../utils/ui')
Page({
  ...ui.fields,
  data:{a:0,b:0,note:'',photo:'',verified:false,error:'',focused:false},
  onLoad(q){
    const id=Number(q.id)
    const db=api.read()
    if(db.role!=='inspect'||!api.points[id]||db.records[id]) return ui.home()
    this.setData({id,point:api.points[id],...db.drafts[id]})
  },
  change(patch){
    this.setData({...patch,error:''})
    const {id,a,b,note,photo,verified}=this.data
    ui.run(this,()=>api.draft(id,{a,b,note,photo,verified}))
  },
  wrong(){this.setData({error:'点位不匹配，请核对'+this.data.point.name})},
  match(){this.change({verified:true})},
  scan(){
    wx.scanCode({scanType:['qrCode'],
      success:({result})=>result===this.data.point.code?this.match():this.wrong(),
      fail:()=>this.setData({error:'未完成扫码，请重试或使用模拟点位。'})})
  },
  choose(e){
    const {id,val}=e.currentTarget.dataset
    this.change({[id]:Number(val)})
  },
  submit(){
    if(this.sending) return
    ui.run(this,()=>{
      api.submit(this.data.id,this.data)
      this.sending=true
      ui.open('result',this.data.id,true)
    })
  }
})
