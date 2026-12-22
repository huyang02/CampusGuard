const api=require('../../api/inspection')
const ui=require('../../utils/ui')
Page({
  ...ui.fields,
  data:{points:api.points,types:['通道占用','设备损坏','其他隐患'],focused:false,id:-1,kind:-1,note:'',photo:'',error:''},
  onLoad(){if(api.read().role!=='student')ui.home()},
  change(patch){this.setData({...patch,error:''})},
  select(e){const {field,value}=e.currentTarget.dataset;this.change({[field]:Number(value)})},
  submit(){
    if(this.done)return
    ui.run(this,()=>{
      const {id,types,kind,note,photo}=this.data
      const oid=api.report(id,types[kind],note,photo)
      this.done=true
      ui.open('order',oid,true)
    })
  }
})
