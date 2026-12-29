<script setup lang="ts">
import {onMounted,ref} from 'vue'
import {ElButton} from 'element-plus'
import {ArrowLeft,ArrowRight,Close} from '@element-plus/icons-vue'

const props=defineProps<{
  title:string;closeLabel:string;alt:string;count:number;index:number;src?:string;failed:boolean
}>()
const emit=defineEmits<{change:[index:number];close:[];retry:[];broken:[event:Event]}>()
const dialog=ref<HTMLDialogElement>()
function step(offset:number){
  const n=props.index+offset
  if(n>=0&&n<props.count)emit('change',n)
}
function close(){
  dialog.value?.close()
  emit('close')
}
onMounted(()=>dialog.value?.showModal())
</script>

<template>
<dialog class="photo-viewer" ref="dialog" :aria-label="title" @click.self="close" @cancel.prevent="close"
  @keydown.left.prevent="step(-1)" @keydown.right.prevent="step(1)">
  <div class="viewer-tools">
    <strong>{{title}}</strong>
    <ElButton circle :icon="Close" :aria-label="closeLabel" @click="close"/>
  </div>
  <div class="image-frame">
    <img v-if="src" :key="src" :src="src" :alt="alt" @error="emit('broken',$event)"/>
    <p v-else-if="failed" role="alert">照片暂时不可用 <ElButton @click="emit('retry')">重新加载</ElButton></p>
    <p v-else role="status">正在读取照片…</p>
  </div>
  <div v-if="count>1" class="viewer-pager">
    <ElButton circle :icon="ArrowLeft" :aria-disabled="index===0" aria-label="上一张照片" @click="step(-1)"/>
    <span aria-live="polite">{{index+1}} / {{count}}</span>
    <ElButton circle :icon="ArrowRight" :aria-disabled="index===count-1" aria-label="下一张照片" @click="step(1)"/>
  </div>
</dialog>
</template>

<style scoped>
.photo-viewer{padding:0;border:1px solid #ffffff26;border-radius:20px;width:min(92vw,1080px);max-height:94dvh;color:#fff;background:#191d20;overflow:hidden;box-shadow:0 16px 80px #0004}
.photo-viewer::backdrop{background:#10161fc4;backdrop-filter:blur(10px)}
.viewer-tools,.viewer-pager,.image-frame{display:flex;align-items:center;justify-content:center;gap:18px}
.viewer-tools,.viewer-pager{padding:12px 18px;min-height:58px}
.viewer-tools{justify-content:space-between}
.viewer-tools strong{font-weight:550;overflow-wrap:anywhere}
.image-frame{background:#101315;height:min(76dvh,calc(92dvh - 124px))}
.image-frame img{width:100%;height:100%;object-fit:contain;animation:picture-in .18s ease-out}
.image-frame p{color:white}
.viewer-pager span{min-width:60px;text-align:center;font-variant-numeric:tabular-nums}
.photo-viewer .el-button.is-circle{background:#ffffff12;border-color:#ffffff26;color:white;width:36px;height:36px;flex-shrink:0}
.photo-viewer .el-button:hover:not(:disabled){background:#ffffff28}
.photo-viewer .el-button[aria-disabled=true]{opacity:.35;cursor:default}
@keyframes picture-in{from{opacity:.5}}
</style>
