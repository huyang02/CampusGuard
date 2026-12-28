const assert=require('node:assert/strict')

// Insert in the middle and let the real idle timer expire before leaving the field.
module.exports=async function checkDraftInput(page,text,suffix,field){
  const input=page.locator('textarea:visible')
  await input.fill(text.slice(0,2)+text.slice(3))
  await input.evaluate(el=>el.setSelectionRange(2,2))
  await page.keyboard.insertText(text[2])
  const saved=([suffix,field,text])=>Object.keys(localStorage).some(key=>
    key.endsWith(suffix)&&wx.getStorageSync(key)?.[field]===text)
  await page.waitForFunction(saved,[suffix,field,text])
  assert.equal(await input.evaluate(el=>document.activeElement===el&&el.selectionStart===3),true)
  assert.equal(await input.inputValue(),text)
  // Blur must persist the last edit without waiting for a timer.
  await page.keyboard.insertText('补')
  await input.blur()
  assert.equal(await page.evaluate(saved,[suffix,field,text.slice(0,3)+'补'+text.slice(3)]),true)
  await input.fill(text)
  await input.blur()
  assert.equal(await page.evaluate(saved,[suffix,field,text]),true)
}
