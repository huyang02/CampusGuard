package cn.campusguard;

import java.util.StringJoiner;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.slf4j.MDC;

/** Never render Throwable messages. They can contain SQL, file paths or WeChat credentials. */
final class Diagnostics {
    private static final Logger LOG=LoggerFactory.getLogger(Diagnostics.class);
    private Diagnostics() {}

    static String trace(){
        String id=MDC.get("traceId");
        return id==null?"-":id;
    }

    static String frames(Throwable failure){
        var chain=new StringJoiner(" <- ");
        for(int i=0;failure!=null&&i<4;i++,failure=failure.getCause()){
            var summary=new StringBuilder(failure.getClass().getName());
            int count=0;
            for(var frame:failure.getStackTrace()){
                String name=frame.getClassName();
                if(!name.startsWith("cn.campusguard.")||name.contains("$$"))continue;
                summary.append(" at ").append(name.substring(name.lastIndexOf('.')+1))
                    .append('.').append(frame.getMethodName()).append(':').append(frame.getLineNumber());
                if(++count==5)break;
            }
            chain.add(summary);
        }
        return chain.toString();
    }

    // Pass only fixed operation names and internal numeric identifiers.
    static void warn(String operation,Throwable failure){
        LOG.warn("traceId={} operation={} {}",trace(),operation,frames(failure));
    }
    static void error(String operation,Throwable failure){
        LOG.error("traceId={} operation={} {}",trace(),operation,frames(failure));
    }
}
