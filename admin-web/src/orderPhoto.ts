import {onUnmounted,ref,shallowRef} from 'vue'
import {trackedFetch} from './api'

export type OrderPhoto={order:string;file:string;url:string;etag:string|null}

// Each panel owns at most one URL. The zoom dialog may borrow a visible panel's
// URL only after the server rechecks both access and the exact file contents.
export function useOrderPhoto(expired:(message:string)=>void){
  const photo=shallowRef<OrderPhoto>()
  const failed=ref(false)
  let reading:AbortController|undefined
  let owned=''
  function clear(){
    reading?.abort()
    if(owned)URL.revokeObjectURL(owned)
    owned=''
    photo.value=undefined
    failed.value=false
  }
  function broken(event:Event){
    if((event.target as HTMLImageElement).src!==photo.value?.url)return
    clear()
    failed.value=true
  }
  async function show(order:string,file:string,visible?:OrderPhoto){
    clear()
    if(!file)return
    const current=reading=new AbortController()
    const match=visible?.order===order&&visible.file===file?visible:undefined
    try{
      const result=await trackedFetch('/api/admin/v1/orders/'+order+'/files/'+file,{
        cache:'no-store',signal:AbortSignal.any([current.signal,AbortSignal.timeout(15000)]),
        headers:match?.etag?{'If-None-Match':match.etag}:{}
      })
      if(current.signal.aborted)return
      if(result.status===401||result.status===403){expired('工单材料权限已变化，请重新登录');return}
      const etag=result.headers.get('etag')
      if(result.status===304&&match?.etag&&match.etag===etag){
        photo.value=match
        return
      }
      if(result.status!==200)throw Error()
      const blob=await result.blob()
      if(!blob.size||!['image/jpeg','image/png'].includes(blob.type))throw Error()
      if(current.signal.aborted)return
      owned=URL.createObjectURL(blob)
      photo.value={order,file,url:owned,etag}
    }catch{
      if(!current.signal.aborted)failed.value=true
    }
  }
  onUnmounted(clear)
  return {photo,failed,clear,broken,show}
}
