package cn.campusguard;

import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.net.SocketException;
import java.net.UnknownHostException;
import org.apache.catalina.connector.Connector;
import org.apache.coyote.http11.Http11NioProtocol;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.web.embedded.tomcat.TomcatServletWebServerFactory;
import org.springframework.boot.web.server.WebServerFactoryCustomizer;
import org.springframework.stereotype.Component;

/** The simulator keeps its loopback endpoint when phone preview is enabled. */
@Component
@ConditionalOnProperty(name = "campus.preview-address")
class LocalPreview implements WebServerFactoryCustomizer<TomcatServletWebServerFactory> {
    private final InetAddress address;

    LocalPreview(@Value("${campus.preview-address}") String ip) throws UnknownHostException, SocketException {
        address = InetAddress.getByName(ip);
        if (!(address instanceof Inet4Address) || !address.getHostAddress().equals(ip)
                || !address.isSiteLocalAddress() || NetworkInterface.getByInetAddress(address) == null) {
            throw new IllegalArgumentException("Preview requires a private IPv4 address on this computer");
        }
    }

    @Override
    public void customize(TomcatServletWebServerFactory factory) {
        var protocol = new Http11NioProtocol();
        protocol.setAddress(address);
        protocol.setPort(factory.getPort());
        factory.addAdditionalTomcatConnectors(new Connector(protocol));
    }
}
