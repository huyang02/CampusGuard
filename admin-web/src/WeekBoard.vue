<script setup lang="ts">
import {computed,ref,watch} from 'vue'
import {DAY,iso,today,weekDays} from './planning'
import {labels,place,tone,type WeekTask} from './week'

const props=defineProps<{monday:number;tasks:WeekTask[];selected:string}>()
defineEmits<{choose:[id:string]}>()
const expanded=ref<string[]>([])
const board=computed(()=>{
  const days=Array.from(weekDays,(name,i)=>({
    name:'周'+name,date:iso(props.monday+i*DAY),slots:[[],[],[],[]] as WeekTask[][],count:0
  }))
  const dates=new Map(days.map(d=>[d.date,d]))
  const positions=new Map<string,{task:WeekTask;slot:WeekTask[];hidden:boolean}>()
  for(const t of props.tasks){
    const day=dates.get(t.serviceDate)!
    const hour=t.startHour
    const slot=day.slots[hour<12?0:hour<17?1:hour<21?2:3]
    positions.set(t.id,{task:t,slot,hidden:slot.length>=2})
    slot.push(t)
    day.count++
  }
  return {days,positions}
})
const slots=computed(()=>[0,1,2,3].filter(i=>board.value.days.some(d=>d.slots[i].length)))
const selection=computed(()=>board.value.positions.get(props.selected))
function entries(date:string,slot:WeekTask[]){
  if(expanded.value.includes(date)||slot.length<=2)return slot
  const current=selection.value
  return current?.hidden&&current.slot===slot?[slot[0],current.task]:slot.slice(0,2)
}
function showDay(date:string){
  if(!expanded.value.includes(date))expanded.value.push(date)
}
function collapse(date:string){
  expanded.value=expanded.value.filter(d=>d!==date)
}
watch(selection,current=>{
  if(current?.hidden)showDay(current.task.serviceDate)
},{immediate:true})
</script>

<template>
<div class="week-board" :style="{'--tracks':slots.length+1}">
  <section class="day" v-for="day in board.days" :key="day.date"
    v-memo="[day,expanded.includes(day.date),selection?.task.serviceDate===day.date?selected:'',day.date===today()]"
    :class="{today:day.date===today()}" :aria-label="day.date">
    <div class="date">
      <span>{{day.name}}{{day.date===today()?' · 今天':''}}</span>
      <b :aria-current="day.date===today()?'date':undefined">{{day.date.slice(-2)}}</b>
      <span v-if="!day.count" class="day-empty">无班次</span>
    </div>
    <div class="slot" v-for="i in slots" :key="i">
      <button v-for="t in entries(day.date,day.slots[i])" :key="t.id" class="shift"
        :class="[tone(t),{selected:t.id===selected}]" :aria-pressed="t.id===selected"
        :title="[place(t),t.routeName||t.shiftKey,t.assigneeNames?.join('、'),'#'+t.id].filter(Boolean).join(' · ')"
        @click="$emit('choose',t.id)">
        <span class="hours">{{t.hours}}</span>
        <b>{{place(t)}}</b>
        <span class="team">{{t.assigneeNames?.join('、')||'查看详情'}}</span>
        <span class="shift-state"><i/>{{labels[tone(t)]}}<strong v-if="t.status!=='cancelled'">{{t.total?t.checked+'/'+t.total:'—'}}</strong></span>
        <span :class="day.slots[i].length>1?'shift-number':'sr'">班次 #{{t.id}}</span>
      </button>
      <button v-if="day.slots[i].length>2&&!expanded.includes(day.date)" class="more" @click="showDay(day.date)">另有 {{day.slots[i].length-2}} 班</button>
      <button v-if="expanded.includes(day.date)&&i===slots.at(-1)" class="more" @click="collapse(day.date)">收起当日</button>
    </div>
  </section>
</div>
</template>

<style scoped>
.week-board{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));padding:0 9px 12px;border-top:1px solid var(--line)}
.day{grid-row:span var(--tracks);display:grid;grid-template-rows:subgrid;min-width:0;padding:0 6px}
.day+.day{border-left:1px solid #edf0f3}
.date{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:5px;padding:13px 0 10px;position:relative;color:var(--sub);font-size:12px}
.date b{display:grid;place-items:center;font-size:16px;border-radius:50%;width:32px;height:32px;color:#191b21}
.today{background:linear-gradient(#f3f8f7,transparent 154px)}
.today .date b{background:#20252d;color:white}
.day-empty{position:absolute;top:calc(100% + 18px);color:#687383}
.slot{display:flex;flex-direction:column;gap:6px;padding:7px 0;min-height:115px}
.slot+.slot{border-top:1px dashed #e7e9ef}
.shift,.more{cursor:pointer;font:inherit;line-height:1.42;border:0;width:100%;border-radius:12px}
.shift{display:flex;position:relative;flex-direction:column;text-align:left;padding:11px 10px;gap:4px;min-height:110px;
  font-size:12px;background:#f5f6f8;color:#525d6e;transition:box-shadow .18s,transform .18s;overflow-wrap:anywhere}
.shift.in_progress{color:#2259ac;background:#e6efff}
.shift.completed{color:#126b53;background:#e9f6ef}
.shift.late{color:#97450c;background:#fff1e4}
.shift.cancelled{color:#69717f;background:#f6f7f8}
.cancelled .hours{text-decoration:line-through}
.shift b{font-size:14px;color:#1c232c;font-weight:600}
.hours{font-variant-numeric:tabular-nums;font-weight:550}
.team,.shift b{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.shift-state{margin-top:auto;padding-top:4px;font-weight:600;display:flex;gap:4px;align-items:center;flex-wrap:wrap}
.shift-state i{width:6px;height:6px;background:currentColor;border-radius:50%}
.shift-state strong{margin-left:auto;font-weight:600}
.shift:hover{box-shadow:inset 0 0 0 1px currentColor;transform:translateY(-1px)}
.shift.selected{box-shadow:inset 0 0 0 2px currentColor,0 3px 7px #1c304011}
.shift:active{transform:scale(.98)}
.shift:focus-visible,.more:focus-visible{outline:3px solid #3875cf;outline-offset:2px}
.more{padding:7px 2px;background:#fff;color:#2259ac;font-size:13px}
.more:hover{background:#eef4ff}
.shift-number{font-size:12px;color:var(--sub)}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
@media(max-width:1330px){.day{padding:0 4px}.shift{padding:9px 7px}.week-board{padding-inline:5px}}
@media(max-width:840px){
  .week-board{display:block;padding:0 14px}
  .day{grid-template-columns:repeat(2,minmax(0,1fr));grid-template-rows:auto;gap:8px;padding:10px 0}
  .day+.day{border-left:0;border-top:1px solid var(--line)}
  .date{grid-column:1/-1;flex-direction:row;justify-content:start;padding:0;gap:8px}
  .date b{order:-1}
  .day-empty{position:static;margin-left:auto}
  .today{background:none}
  .slot{display:contents}
  .shift{padding:11px 12px}
}
</style>
