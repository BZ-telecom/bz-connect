package ca.bztelecom.phone;

import android.os.Process;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Sockets UDP pour le SIP classique et la voix RTP (src/platform/sip-android.ts).
 * Le plugin ne fait que transporter des paquets : la logique SIP/RTP est dans le JavaScript.
 */
@CapacitorPlugin(name = "BzUdp")
public class BzUdpPlugin extends Plugin {

    private final Map<Integer, DatagramSocket> sockets = new ConcurrentHashMap<>();
    private final AtomicInteger nextId = new AtomicInteger(1);
    private final ExecutorService dns = Executors.newSingleThreadExecutor();

    /** Adresse IPv4 d'un nom de serveur. */
    @PluginMethod
    public void resolve(PluginCall call) {
        String host = call.getString("host", "");
        dns.execute(() -> {
            try {
                for (InetAddress a : InetAddress.getAllByName(host)) {
                    if (a instanceof Inet4Address) {
                        JSObject r = new JSObject();
                        r.put("address", a.getHostAddress());
                        call.resolve(r);
                        return;
                    }
                }
                call.reject("Pas d'adresse IPv4 pour " + host);
            } catch (Exception e) {
                call.reject("Adresse introuvable : " + host);
            }
        });
    }

    /** Adresse locale (Wi-Fi ou données mobiles) utilisée pour joindre une destination. */
    @PluginMethod
    public void localAddress(PluginCall call) {
        String address = call.getString("address", "");
        int port = call.getInt("port", 5060);
        String local = "0.0.0.0";
        try (DatagramSocket probe = new DatagramSocket()) {
            probe.connect(new InetSocketAddress(address, port)); // aucun paquet n'est envoyé
            local = probe.getLocalAddress().getHostAddress();
        } catch (Exception ignored) {
        }
        JSObject r = new JSObject();
        r.put("address", local);
        call.resolve(r);
    }

    /** Ouvre une socket sur un port libre ; les paquets reçus arrivent par l'événement « packet ». */
    @PluginMethod
    public void bind(PluginCall call) {
        boolean rtp = call.getBoolean("rtp", false);
        try {
            DatagramSocket socket = new DatagramSocket(0);
            int id = nextId.getAndIncrement();
            sockets.put(id, socket);
            Thread reader = new Thread(() -> receive(id, socket, rtp), "bz-udp-" + id);
            reader.setDaemon(true);
            reader.start();
            JSObject r = new JSObject();
            r.put("id", id);
            r.put("port", socket.getLocalPort());
            call.resolve(r);
        } catch (Exception e) {
            call.reject("Ouverture de la socket UDP impossible : " + e.getMessage());
        }
    }

    @PluginMethod
    public void send(PluginCall call) {
        DatagramSocket socket = sockets.get(call.getInt("id", 0));
        if (socket == null) {
            call.reject("Socket fermée");
            return;
        }
        try {
            byte[] data = Base64.decode(call.getString("data", ""), Base64.NO_WRAP);
            InetAddress to = InetAddress.getByName(call.getString("address", "")); // adresse IP : pas de DNS
            socket.send(new DatagramPacket(data, data.length, to, call.getInt("port", 0)));
            call.resolve();
        } catch (Exception e) {
            call.reject("Envoi UDP impossible : " + e.getMessage());
        }
    }

    @PluginMethod
    public void close(PluginCall call) {
        DatagramSocket socket = sockets.remove(call.getInt("id", 0));
        if (socket != null) socket.close();
        call.resolve();
    }

    @Override
    protected void handleOnDestroy() {
        for (DatagramSocket socket : sockets.values()) socket.close();
        sockets.clear();
        dns.shutdownNow();
    }

    private void receive(int id, DatagramSocket socket, boolean rtp) {
        if (rtp) Process.setThreadPriority(Process.THREAD_PRIORITY_URGENT_AUDIO);
        byte[] buffer = new byte[65535];
        DatagramPacket packet = new DatagramPacket(buffer, buffer.length);
        while (!socket.isClosed()) {
            try {
                packet.setLength(buffer.length);
                socket.receive(packet);
                JSObject o = new JSObject();
                o.put("id", id);
                o.put("address", packet.getAddress().getHostAddress());
                o.put("port", packet.getPort());
                o.put("data", Base64.encodeToString(buffer, 0, packet.getLength(), Base64.NO_WRAP));
                notifyListeners("packet", o);
            } catch (Exception e) {
                if (socket.isClosed()) return;
            }
        }
    }
}
