<script setup lang="ts">
import {computed,onUnmounted,ref,watch} from 'vue'
import {ElButton} from 'element-plus'
import {mutation,problem,within,type Stop,type Route} from './planning'
import {areaName,placeName,standardName,entries,changes,type Library,type Mode,type Line,type Revision,type Definition,type Check} from './standards'

const props=defineProps<{lib:Library;mode:Mode;base?:Route|Definition;source?:Line|Revision}>()
const emit=defineEmits<{saved:[id:string,message:string];close:[];expired:[message:string]}>()
const areaId=ref(props.base?.areaId||props.lib.areas[0]?.id||'')
const name=ref(props.base?.name||''),reason=ref('')
const items=ref<Check[]>([]),points=ref<Stop[]>([])
const saving=ref(false),preview=ref(false),error=ref('')
const send=mutation(),life=new AbortController()
const scope=computed(()=>within(props.lib.areas,areaId.value))
const places=computed(()=>props.lib.places.filter(p=>p.enabled&&scope.value.has(p.areaId)))
const versions=computed(()=>props.lib.versions.filter(v=>props.lib.templates.some(t=>t.id===v.templateId&&scope.value.has(t.areaId))))
const action={template:'创建模板',check:'发布标准',route:'发布路线',retire:'停用路线'}
const rows=computed(()=>props.mode==='check'?items.value:points.value)
function add(){
  if(props.mode==='check'){
    items.value.push({key:'',name:'',category:'',standard:'',minAbnormalPhotos:1})
  }else points.value.push({pointId:'',templateVersionId:'',seq:points.value.length+1})
}
if(props.source&&'items' in props.source)items.value=props.source.items.map(c=>({...c}))
if(props.source&&'points' in props.source)points.value=props.source.points.map(p=>({...p}))
if((props.mode==='check'||props.mode==='route')&&!rows.value.length)add()
watch(areaId,()=>{
  for(const p of points.value){
    if(!places.value.some(q=>q.id===p.pointId))p.pointId=''
    if(!versions.value.some(v=>v.id===p.templateVersionId))p.templateVersionId=''
  }
})
function move(i:number,step:number){
  function swap<T>(array:T[]){const [row]=array.splice(i,1);array.splice(i+step,0,row)}
  if(props.mode==='check')swap(items.value)
  else swap(points.value)
}
const next=computed(()=>entries(props.lib,props.mode==='check'?
  {id:'',revision:0,items:items.value}:{id:'',revision:0,name:name.value,points:points.value}))
const diff=computed(()=>{
  const list=changes(entries(props.lib,props.source),next.value)
  if(props.mode==='route'&&props.base&&name.value!==props.base.name)
    list.unshift('路线名称 · '+props.base.name+' → '+name.value)
  return list
})
function cancel(){
  return !saving.value&&confirm('放弃本次未保存的修改？')
}
defineExpose({cancel})
function verify(){
  if((props.mode==='template'||props.mode==='route')&&!name.value)return '请填写名称'
  if(props.mode==='retire'&&!reason.value)return '请填写停用原因'
  if(props.mode==='check'){
    const keys=new Set(items.value.map(c=>c.key))
    if(keys.size!==items.value.length)return '检查项编号不能重复'
    if(items.value.some(c=>!c.key||!c.name||!c.category||!c.standard))return '请填写完整的检查项'
  }
  if(props.mode==='route'){
    const ids=new Set(points.value.map(p=>p.pointId))
    if(ids.size!==points.value.length)return '同一路线不能重复选择点位'
    if(points.value.some(p=>!places.value.some(q=>q.id===p.pointId)||!versions.value.some(v=>v.id===p.templateVersionId)))
      return '请重新选择停用、缺失或超出区域的点位及标准'
  }
  if((props.mode==='check'||props.mode==='route')&&!diff.value.length)return '内容没有变化，无需发布'
  return ''
}
async function submit(){
  if(saving.value)return
  error.value=verify()
  if(error.value)return
  if(!preview.value){preview.value=true;return}
  const base=props.base
  const version=base?.version||0
  const target={areaId:areaId.value,name:name.value}
  let path:string,input:object
  switch(props.mode){
    case 'template':path='/templates';input=target;break
    case 'check':path='/templates/'+base!.id+'/versions';input={version,items:items.value};break
    case 'retire':path='/routes/'+base!.id+'/retire';input={version,reason:reason.value};break
    case 'route':
      path=base?'/routes/'+base.id+'/versions':'/routes'
      input={...target,version,points:points.value.map((p,i)=>({...p,seq:i+1}))}
  }
  saving.value=true
  try{
    const result=await send<{id:string}>(path,input,life.signal)
    if(!life.signal.aborted)emit('saved',base?.id||result.id,props.mode==='template'?'模板已创建，请添加检查项并发布首版':action[props.mode]+'成功')
  }catch(e){if(!life.signal.aborted)error.value=problem(e,m=>emit('expired',m))}
  finally{saving.value=false}
}
onUnmounted(()=>life.abort())
</script>

<template>
<form class="version-editor panel" @submit.prevent="submit">
  <div class="bar">
    <h2>{{action[mode]}}<span v-if="base"> · {{base.name}}</span></h2>
    <ElButton :disabled="saving" @click="cancel()&&emit('close')">放弃编辑</ElButton>
  </div>
  <template v-if="preview">
    <h3>{{areaName(lib,areaId)}} · {{name}}</h3>
    <p v-if="mode==='retire'">停用后不能再用该路线新建计划，旧草稿和已发布班次仍保留原内容。原因为{{reason}}</p>
    <p v-else-if="mode==='template'">先创建空模板。发布检查项后才能用于路线或计划。</p>
    <template v-else>
      <p>请核对以下顺序及要求。发布后已保存的计划和历史班次保持不变。</p>
      <ol><li v-for="r in next" :key="r.key"><b>{{r.title}}</b><p>{{r.text}}</p></li></ol>
      <div v-if="source" class="difference"><b>与当前版本相比</b><p v-for="(line,i) in diff" :key="i">{{line}}</p></div>
    </template>
  </template>
  <template v-else>
    <div v-if="mode==='route'||mode==='template'" class="fields">
      <label>所属区域<select v-model="areaId" required :disabled="!!base">
        <option v-for="a in lib.areas" :key="a.id" :value="a.id">{{areaName(lib,a.id)}}</option>
      </select></label>
      <label>{{mode==='route'?'路线名称':'模板名称'}}<input v-model.trim="name" required maxlength="100"/></label>
    </div>
    <label v-if="mode==='retire'">停用原因<input v-model.trim="reason" required maxlength="500"/></label>
    <template v-if="mode==='route'||mode==='check'">
      <p v-if="mode==='route'">每站选择一个点位和固定的标准版本。改版时可保留原版本或手动更新。</p>
      <p v-else>同一检查项沿用原编号，方便核对改动。异常照片要求为 1 至 6 张。</p>
      <section v-for="(_,i) in rows" :key="i" class="edit-row">
        <div class="actions">
          <b>第 {{i+1}} {{mode==='check'?'项':'站'}}</b>
          <ElButton text :disabled="!i" @click="move(i,-1)">上移</ElButton>
          <ElButton text :disabled="i===rows.length-1" @click="move(i,1)">下移</ElButton>
          <ElButton text :disabled="rows.length===1" @click="rows.splice(i,1)">移除</ElButton>
        </div>
        <div v-if="mode==='check'" class="fields">
          <label>检查项编号<input v-model.trim="items[i].key" required maxlength="128"/></label>
          <label>检查项名称<input v-model.trim="items[i].name" required maxlength="128"/></label>
          <label>分类<input v-model.trim="items[i].category" required maxlength="128"/></label>
          <label>最少异常照片<input type="number" min="1" max="6" required v-model.number="items[i].minAbnormalPhotos"/></label>
          <label class="wide">检查标准<textarea required maxlength="500" v-model.trim="items[i].standard"/></label>
        </div>
        <div v-else class="fields">
          <label>巡检点位<select v-model="points[i].pointId" required>
            <option value="" disabled>请选择启用的点位</option>
            <option v-for="p in places" :key="p.id" :value="p.id">{{placeName(lib,p.id)}}</option>
          </select></label>
          <label>标准版本<select v-model="points[i].templateVersionId" required>
            <option value="" disabled>请选择已发布的版本</option>
            <option v-for="v in versions" :key="v.id" :value="v.id">{{standardName(lib,v.id)}}</option>
          </select></label>
        </div>
      </section>
      <ElButton :disabled="rows.length>=100" @click="add">{{mode==='check'?'添加检查项':'添加站点'}}</ElButton>
    </template>
  </template>
  <p v-if="error" class="error" role="alert">{{error}}</p>
  <div class="actions confirm">
    <ElButton v-if="preview" :disabled="saving" @click="preview=false;error=''">返回修改</ElButton>
    <ElButton native-type="submit" type="primary" :loading="saving">{{preview?'确认'+action[mode]:'核对内容'}}</ElButton>
  </div>
</form>
</template>
