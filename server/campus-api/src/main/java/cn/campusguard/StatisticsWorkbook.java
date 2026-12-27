package cn.campusguard;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.Map;
import org.apache.poi.ss.usermodel.*;
import org.apache.poi.ss.util.CellRangeAddress;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;

/** One printable sheet. The only user-generated field, the area label, is always a text cell. */
final class StatisticsWorkbook {
    private static final DateTimeFormatter LOCAL=DateTimeFormatter.ofPattern("uuuu-MM-dd HH:mm:ss.SSS")
        .withZone(ZoneId.of("Asia/Shanghai"));
    private final Sheet sheet;
    private final Map<String,Long> counts;
    private final CellStyle title,meta,header,label,number,percent,note;

    static byte[] write(String area,Statistics.Export input,Map<String,Long> counts) throws IOException {
        try(var book=new XSSFWorkbook();var out=new ByteArrayOutputStream()){
            new StatisticsWorkbook(book,counts).render(area,input);
            book.write(out);
            return out.toByteArray();
        }
    }

    private StatisticsWorkbook(Workbook book,Map<String,Long> counts){
        this.counts=counts;
        sheet=book.createSheet("统计汇总");
        sheet.setDisplayGridlines(false);
        sheet.setFitToPage(true);
        sheet.getPrintSetup().setPaperSize(PrintSetup.A4_PAPERSIZE);
        sheet.getPrintSetup().setFitWidth((short)1);
        sheet.getPrintSetup().setFitHeight((short)1);
        sheet.setHorizontallyCenter(true);
        sheet.createFreezePane(0,5);
        int[] widths={22,16,18,56};
        for(int i=0;i<widths.length;i++)sheet.setColumnWidth(i,widths[i]*256);
        title=style(book,17,true,IndexedColors.WHITE,IndexedColors.DARK_TEAL);
        meta=style(book,11,false,IndexedColors.DARK_TEAL,IndexedColors.GREY_25_PERCENT);
        header=style(book,11,true,IndexedColors.WHITE,IndexedColors.BLUE_GREY);
        label=style(book,11,true,IndexedColors.DARK_TEAL,null);
        note=style(book,10,false,IndexedColors.BLACK,null);
        number=style(book,12,true,IndexedColors.BLACK,IndexedColors.LIGHT_TURQUOISE);
        number.setAlignment(HorizontalAlignment.CENTER);
        number.setDataFormat(book.createDataFormat().getFormat("#,##0"));
        percent=book.createCellStyle();
        percent.cloneStyleFrom(number);
        percent.setDataFormat(book.createDataFormat().getFormat("0.0%"));
    }

    private CellStyle style(Workbook book,int size,boolean bold,IndexedColors ink,IndexedColors fill){
        var font=book.createFont();
        font.setFontName("Microsoft YaHei");
        font.setFontHeightInPoints((short)size);
        font.setBold(bold);
        font.setColor(ink.getIndex());
        var style=book.createCellStyle();
        style.setFont(font);
        style.setWrapText(true);
        style.setVerticalAlignment(VerticalAlignment.CENTER);
        style.setIndention((short)1);
        if(fill!=null){
            style.setFillForegroundColor(fill.getIndex());
            style.setFillPattern(FillPatternType.SOLID_FOREGROUND);
        }
        return style;
    }

    private void row(int index,int height,CellStyle... styles){
        var row=sheet.createRow(index-1);
        row.setHeightInPoints(height);
        for(int i=0;i<styles.length;i++)row.createCell(i).setCellStyle(styles[i]);
    }
    private void banner(int index,String text,int height,CellStyle style){
        row(index,height,style);
        sheet.addMergedRegion(new CellRangeAddress(index-1,index-1,0,3));
        sheet.getRow(index-1).getCell(0).setCellValue(text);
    }
    private void columns(int index,String... texts){
        row(index,25,header,header,header,header);
        for(int i=0;i<texts.length;i++)sheet.getRow(index-1).getCell(i).setCellValue(texts[i]);
    }
    private void metric(int index,String name,String key,String unit,String definition){
        row(index,31,label,number,note,note);
        var r=sheet.getRow(index-1);
        r.getCell(0).setCellValue(name);
        r.getCell(1).setCellValue(counts.get(key).doubleValue());
        r.getCell(2).setCellValue(unit);
        r.getCell(3).setCellValue(definition);
    }
    private void rate(int index,String name,String numerator,String denominator,String definition){
        long n=counts.get(numerator),d=counts.get(denominator);
        row(index,30,label,percent,note,note);
        var r=sheet.getRow(index-1);
        r.getCell(0).setCellValue(name);
        if(d==0)r.getCell(1).setCellValue("—");
        else r.getCell(1).setCellValue((double)n/d);
        r.getCell(2).setCellValue(n+" / "+d);
        r.getCell(3).setCellValue(definition);
    }

    private void render(String area,Statistics.Export input){
        banner(1,"校安巡检    /    巡检与工单统计汇总",42,title);
        banner(2,"统计辖区    "+area+"   #"+input.areaId()+"（含下级区域）",area.length()>44?96:30,meta);
        banner(3,"统计日期    "+input.from()+" 至 "+input.to()+"    ｜    截至 "+LOCAL.format(input.asOf())+" 北京时间",30,meta);
        columns(5,"完成情况","比率","分子 / 分母","计算方式");
        rate(6,"任务完成率","completedTasks","dueTasks","已完成班次 ÷ 到期班次");
        rate(7,"按期完成率","onTimeTasks","dueTasks","按期完成班次 ÷ 到期班次");
        rate(8,"工单关闭率","closedOrders","validOrders","已关闭工单 ÷ 有效工单");
        columns(10,"巡检","数量","单位","按班次开始日统计");
        metric(11,"到期班次","dueTasks","班","已到截止时间，排除已取消的班次。");
        metric(12,"已完成班次","completedTasks","班","到期班次中，截至统计时点已完成，含逾期完成。");
        metric(13,"按期完成班次","onTimeTasks","班","到期班次中，在截止时间前或准时完成。");
        metric(14,"漏巡点位","missedPoints","个","到期时未实查，含后来已补巡的记录。");
        metric(15,"尚未补巡","outstandingPoints","个","漏巡点位中，截至统计时点仍未实查。");
        columns(17,"工单","数量","单位","按工单创建日统计");
        metric(18,"有效工单","validOrders","单","排除截至统计时点已作废或被合并的工单。");
        metric(19,"已关闭工单","closedOrders","单","有效工单中，已通过复查并关闭。");
        metric(20,"逾期未结","overdueOrders","单","已派单，超过整改期限且仍未关闭。");
        metric(21,"尚未派单","unassignedOrders","单","截至统计时点仍未派单的有效工单。");
        banner(23,"日期含首尾两天。横线表示分母为零。各项计数可能重叠，请勿直接相加。",30,meta);
    }
}
