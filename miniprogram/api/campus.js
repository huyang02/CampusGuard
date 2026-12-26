// One deployment, one site. Aliases affect presentation only. IDs and scan codes stay unchanged.
const site={
  name:'江苏科技大学 · 梦溪校区',campus:'梦溪校区',
  buildings:{A:'综合楼 B',B:'综合楼 C'},
  reference:{latitude:32.195582,longitude:119.468232,scale:17,
    name:'江苏科技大学梦溪校区 · 综合楼（参考）',address:'江苏省镇江市京口区梦溪路 2 号'}
}
function place(value=''){
  return (value||'').replace(/教学楼\s*([AB])\s*栋/g,(_,id)=>site.buildings[id])
    .replace(/演示校区/g,site.campus).replace(/([一二三四五六七八九十]+楼) · \1/g,'$1')
}
function location(name){
  const parts=place(name).split(/\s*·\s*/)
  if(parts.length>1&&parts[0]===site.campus)parts.shift()
  const building=parts.length>1?parts.shift():''
  return {building,spot:parts.join(' · ')}
}
function reference(area){
  return Object.values(site.buildings).includes(place(area))?site.reference:null
}
function searchPlace(value){
  let text=value.replace(/[\s·]+/g,'')
  for(const [id,name] of Object.entries(site.buildings)){
    text=text.replace(new RegExp(name.replace(/\s/g,''),'ig'),'教学楼'+id+'栋')
  }
  if(/^(综|综合|综合楼)$/.test(text))return '教学楼'
  return text.replace(/综合楼/g,'教学楼')
}
module.exports={searchPlace,site,place,reference,location}
