<script setup lang="ts">
import {ref,watch} from 'vue'
import {ElButton,ElIcon} from 'element-plus'
import {ArrowLeft,ArrowRight,FullScreen,Picture} from '@element-plus/icons-vue'
import {useOrderPhoto,type OrderPhoto} from './orderPhoto'

const props=defineProps<{order:string;files:string[];title:string}>()
const emit=defineEmits<{expired:[message:string];view:[photo:OrderPhoto]}>()
const index=ref(0)
const {photo,failed,broken,show:read}=useOrderPhoto(m=>emit('expired',m))
function show(n:number){
  index.value=n
  void read(props.order,props.files[n])
}
watch([()=>props.order,()=>props.files],()=>show(0),{immediate:true})
</script>

<template>
<div class="review-photo">
  <button v-if="photo" class="enlarge" :aria-label="'放大'+title" @click="emit('view',photo)">
    <img :src="photo.url" :alt="title+' · 照片 '+(index+1)" @error="broken"/>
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
