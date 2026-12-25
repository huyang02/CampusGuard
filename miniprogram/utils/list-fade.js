// Keep the current rows mounted while the next filter loads. Rapid taps share one exit.
function finishListFade(event){
  if(event && event.target.id!==event.currentTarget.id)return
  this.releaseFade?.()
  this.listFade=this.releaseFade=null
}

function fadeOut(owner){
  if(owner.listFade)return owner.listFade
  if(owner.data.fading || (typeof window!=='undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches))return
  owner.listFade=new Promise(resolve=>{
    // Some clients omit transitionend when the view is hidden or motion is disabled.
    const timer=setTimeout(()=>owner.finishListFade(),180)
    owner.releaseFade=()=>{clearTimeout(timer);resolve()}
  })
  return owner.listFade
}

module.exports={fadeOut,finishListFade}
