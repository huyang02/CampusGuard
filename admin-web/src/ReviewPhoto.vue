<script setup lang="ts">
import {onUnmounted,ref,watch} from 'vue'
import {ElButton,ElIcon} from 'element-plus'
import {ArrowLeft,ArrowRight,FullScreen,Picture} from '@element-plus/icons-vue'
import {trackedFetch} from './api'

const props=defineProps<{order:string;files:string[];title:string}>()
const emit=defineEmits<{expired:[message:string];view:[id:string]}>()
const index=ref(0),url=ref(''),failed=ref(false)
let ctrl=new AbortController()
function clear(){
  ctrl.abort()
  if(url.value)URL.revokeObjectURL(url.value)
  url.value=''
  failed.value=false
}
async function show(n:number){
  clear()
  index.value=n
  const id=props.files[n]
  if(!id)return
  ctrl=new AbortController()
  const signal=ctrl.signal
  try{
    const result=await trackedFetch('/api/admin/v1/orders/'+props.order+'/files/'+id,
      {cache:'no-store',signal:AbortSignal.any([signal,AbortSignal.timeout(15000)])})
    if(signal.aborted)return
    if([401,403].includes(result.status)){emit('expired','材料权限已变化，请重新登录');return}
    if(!result.ok)throw Error()
    const blob=await result.blob()
    if(!['image/jpeg','image/png'].includes(blob.type))throw Error()
    if(!signal.aborted)url.value=URL.createObjectURL(blob)
  }catch{if(!signal.aborted)failed.value=true}
}
watch(()=>props.files,()=>show(0),{immediate:true})
onUnmounted(clear)
</script>

<template>
<div class="review-photo">
  <button v-if="url&&!failed" class="enlarge" :aria-label="'放大'+title" @click="emit('view',files[index])">
    <img :src="url" :alt="title+' · 照片 '+(index+1)" @error="failed=true"/>
    <ElIcon><FullScreen/></ElIcon>
  </button>
  <div v-else class="empty-photo">
    <ElIcon><Picture/></ElIcon>
    <span v-if="!files.length">暂无照片</span>
    <template v-else-if="failed">照片暂时不可用 <ElButton @click="show(index)">重试</ElButton></template>
    <span v-else>正在读取照片…</span>
  </div>
  <div v-if="files.length>1" class="carousel">
    <ElButton :icon="ArrowLeft" circle :aria-label="title+'上一张'" :disabled="!index" @click="show(index-1)"/>
    <span aria-live="polite">{{index+1}} / {{files.length}}</span>
    <ElButton :icon="ArrowRight" circle :aria-label="title+'下一张'" :disabled="index+1===files.length" @click="show(index+1)"/>
  </div>
</div>
</template>
