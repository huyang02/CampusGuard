// Share the same form, validation and requests with standalone notification links.
module.exports=({data,onLoad,onUnload,onShow,onHide,...methods})=>({
  options:{addGlobalClass:true},
  properties:{entry:String,target:String},
  data:{...data,embedded:true},
  methods:{
    ...methods,
    backPage(){
      if(this.data.presetOpen)return this.closePresets()
      if(this.data.writing||this.data.uploading)return
      if(this.data.target)return this.triggerEvent('home')
      if(this.data.opening||this.data.detail||this.data.compose||this.data.mapPoint)return this.back()
      this.triggerEvent('home')
    }
  },
  lifetimes:{
    attached(){onLoad.call(this,{scope:this.data.entry,noticeId:this.data.target})},
    detached(){onUnload.call(this)}
  },
  pageLifetimes:{
    show(){onShow?.call(this)},
    hide(){onHide?.call(this)}
  },
  observers:{
    'detail,compose,opening,mapPoint'(detail,compose,opening,mapPoint){
      const nested=!!(detail||compose||opening||mapPoint)
      if(!!this.nested===nested)return
      this.nested=nested
      this.triggerEvent('depth',{nested})
    }
  }
})
