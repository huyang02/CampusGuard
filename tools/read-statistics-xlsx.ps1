# Inspect only the fixed-size workbook made by the isolated statistics test.
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.IO.Compression
$bytes=[Convert]::FromBase64String([Console]::In.ReadToEnd())
$stream=[IO.MemoryStream]::new($bytes)
$zip=[IO.Compression.ZipArchive]::new($stream,[IO.Compression.ZipArchiveMode]::Read)
function Read-WorkbookXml([string]$path){
  $reader=[IO.StreamReader]::new($zip.GetEntry($path).Open())
  try {return [xml]($reader.ReadToEnd())} finally {$reader.Dispose()}
}
try {
  if(@($zip.Entries | Where-Object {$_.FullName -match '^xl/worksheets/sheet[0-9]+.xml$'}).Count -ne 1){throw 'Expected one sheet'}
  $strings=(Read-WorkbookXml 'xl/sharedStrings.xml').sst.si
  $sheet=(Read-WorkbookXml 'xl/worksheets/sheet1.xml').worksheet
  $styles=(Read-WorkbookXml 'xl/styles.xml').styleSheet.cellXfs.xf
  $cells=@{}
  foreach($row in $sheet.sheetData.row){
    foreach($cell in $row.c){
      if($cell.f){throw 'Unexpected formula'}
      if($cell.t -eq 's'){$cells[$cell.r]=$strings[[int]$cell.v].InnerText}
      else {
        $cells[$cell.r]=[double]::Parse($cell.v,[Globalization.CultureInfo]::InvariantCulture)
        if($cell.r -match '^B[678]$' -and $styles[[int]$cell.s].numFmtId -eq '0'){throw 'Missing rate format'}
      }
    }
  }
  $cells | ConvertTo-Json -Compress
} finally {$zip.Dispose();$stream.Dispose()}
