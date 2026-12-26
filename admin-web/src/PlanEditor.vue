<script setup lang="ts">
import {computed,onUnmounted,ref,watch} from 'vue'
import {ElButton} from 'element-plus'
import {request} from './api'
import {all,mutation,period,problem,today,weekDays,within,type Catalog,type Cycle,type Inspector,type Stop} from './planning'

const props=defineProps<{catalog:Catalog}>()
const emit=defineEmits<{created:[id:string];close:[];expired:[message:string]}>()
const areaId=ref(''),ownerId=ref(''),routeId=ref(''),shiftKey=ref('')
const startLocal=ref('08:00'),endLocal=ref('09:00')
const from=ref(today()),to=ref(today()),weekly=ref(false),weekdays=ref<number[]>([])
const owners=ref<Inspector[]>([]),points=ref<Stop[]>([])
const reading=ref(false),saving=ref(false),error=ref('')
const send=mutation()
const life=new AbortController()
let choice:AbortController|undefined
const routes=computed(()=>props.catalog.routes.filter(r=>r.areaId===areaId.value&&r.status==='active'))
const route=computed(()=>routes.value.find(r=>r.id===routeId.value))
const scope=computed(()=>within(props.catalog.areas,areaId.value))
const places=computed(()=>props.catalog.points.filter(p=>p.enabled&&scope.value.has(p.areaId)))
const standards=computed(()=>props.catalog.standards.filter(t=>t.latestVersionId&&scope.value.has(t.areaId)))
const clock=computed(()=>period({startLocal:startLocal.value,endLocal:endLocal.value}))
const label=(id:string)=>props.catalog.areas.find(a=>a.id===id)?.name
const fail=(e:unknown)=>{error.value=problem(e,m=>emit('expired',m))}
function add(){
  points.value.push({pointId:'',templateVersionId:standards.value[0]?.latestVersionId||'',seq:points.value.length+1})
}
function earlier(i:number){
  const [item]=points.value.splice(i,1)
  points.value.splice(i-1,0,item)
}
watch(from,value=>{if(value>to.value)to.value=value})
watch(areaId,()=>{
  routeId.value=routes.value[0]?.id||''
  ownerId.value=''
  owners.value=[]
})
watch([areaId,routeId],async()=>{
  choice?.abort()
  const controller=choice=new AbortController()
  const {signal}=controller
  points.value=[]
  error.value=''
  reading.value=true
  try{
    const selected=route.value
    const [people,path]=await Promise.all([
      all<Inspector>('/assignees?areaId='+areaId.value,signal),
      selected?request<{points:Stop[]}>('/routes/'+selected.id+'?version='+selected.version,{signal}):undefined
    ])
    if(signal.aborted)return
    owners.value=people
    if(path)points.value=path.points
    else add()
  }catch(e){if(!signal.aborted)fail(e)}
  finally{if(!signal.aborted)reading.value=false}
})
async function save(){
  if(saving.value||reading.value)return
  error.value=''
  if(!shiftKey.value.trim()){error.value='请输入班次名称';return}
  if(startLocal.value===endLocal.value){error.value='起止时间不能相同';return}
  if(weekly.value&&(!weekdays.value.length||to.value<from.value)){error.value='请选择有效日期区间和执行星期';return}
  if(!points.value.length||new Set(points.value.map(p=>p.pointId)).size!==points.value.length){
    error.value='请选择至少一个点位，点位不能重复';return
  }
  const schedule:Cycle=weekly.value?{type:'weekly',from:from.value,to:to.value,weekdays:[...weekdays.value].sort()}:
    {type:'once',serviceDate:from.value}
  const stops=route.value?{routeId:route.value.id,routeVersion:route.value.version}:
    {points:points.value.map((p,i)=>({...p,seq:i+1}))}
  saving.value=true
  try{
    const result=await send<{id:string}>('/plans',{areaId:areaId.value,ownerId:ownerId.value,
      shiftKey:shiftKey.value.trim(),startLocal:startLocal.value,endLocal:endLocal.value,schedule,...stops},life.signal)
    emit('created',result.id)
  }catch(e){if(!life.signal.aborted)fail(e)}
  finally{saving.value=false}
}
onUnmounted(()=>{life.abort();choice?.abort()})
</script>
<template>
<form class="panel editor" @submit.prevent="save">
  <h2>新建计划</h2>
  <p>先保存草稿，再核对发布日期。保存时不会生成班次。</p>
  <fieldset :disabled="saving">
    <div class="fields">
      <label>计划区域<select required v-model="areaId" id="plan-area">
        <option disabled value="">选择管理区域</option>
        <option v-for="a in catalog.areas" :key="a.id" :value="a.id">{{a.parentId?label(a.parentId)+' / ':''}}{{a.name}}</option>
      </select></label>
      <label>巡检员<select required id="plan-owner" v-model="ownerId" :disabled="!areaId||reading">
        <option disabled value="">{{areaId&&!reading&&!owners.length?'该区域暂无巡检员':'选择执行人'}}</option>
        <option v-for="u in owners" :key="u.id" :value="u.id">{{u.name}} · #{{u.id}}</option>
      </select></label>
      <label>班次名称<input required maxlength="64" id="plan-shift" v-model="shiftKey" placeholder="例如 夜间消防巡检"></label>
      <label>执行频次<select v-model="weekly" id="plan-cycle"><option :value="false">单次</option><option :value="true">每周</option></select></label>
      <label>开始日<input required type="date" id="plan-from" v-model="from" max="9999-12-31"></label>
      <label v-if="weekly">截止日<input required type="date" id="plan-to" v-model="to" :min="from" max="9999-12-31"></label>
      <label>开始时间<input required type="time" id="plan-start" v-model="startLocal"></label>
      <label>结束时间<input required type="time" id="plan-end" v-model="endLocal"></label>
    </div>
    <div v-if="weekly" class="days"><label v-for="(day,i) in weekDays" :key="day">
      <input type="checkbox" v-model="weekdays" :value="i+1">周{{day}}
    </label></div>
    <p>北京时间　{{clock}}</p>
    <template v-if="areaId">
      <label>路线与检查标准<select v-model="routeId" id="plan-route">
        <option value="">直接选择点位和模板</option>
        <option v-for="r in routes" :key="r.id" :value="r.id">{{r.name}} · v{{r.version}}</option>
      </select></label>
      <p v-if="reading">正在读取路线与执行人…</p>
      <ol v-else-if="route"><li v-for="p in points" :key="p.seq">{{catalog.points.find(q=>q.id===p.pointId)?.name||'#'+p.pointId}} · 模板版本 #{{p.templateVersionId}}</li></ol>
      <p v-else-if="!standards.length||!places.length">没有可用点位或已发布模板，请检查所选区域及下级区域。</p>
      <template v-else>
        <div v-for="(p,i) in points" :key="i" class="stop">
          <strong>{{i+1}}</strong>
          <select v-model="p.pointId" required aria-label="巡检点位">
            <option value="" disabled>选择点位</option>
            <option v-for="q in places" :key="q.id" :value="q.id">{{label(q.areaId)}} · {{q.name}}（{{q.code}}）</option>
          </select>
          <select required v-model="p.templateVersionId" aria-label="检查模板">
            <option v-for="t in standards" :key="t.id" :value="t.latestVersionId">{{t.name}} · 版本 #{{t.latestVersionId}}</option>
          </select>
          <button type="button" :disabled="!i" @click="earlier(i)">上移</button>
          <button type="button" @click="points.splice(i,1)">移除</button>
        </div>
        <ElButton :disabled="points.length>=100" @click="add">添加点位</ElButton>
      </template>
    </template>
  </fieldset>
  <p class="error" v-if="error" role="alert">{{error}}</p>
  <div class="actions">
    <ElButton :disabled="saving" @click="emit('close')">放弃编辑</ElButton>
    <ElButton type="primary" native-type="submit" :loading="saving" :disabled="reading||!ownerId||!points.length||(!route&&!standards.length)">保存草稿</ElButton>
  </div>
</form>
</template>
