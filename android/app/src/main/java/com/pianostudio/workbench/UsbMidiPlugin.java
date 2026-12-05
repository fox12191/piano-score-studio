package com.pianostudio.workbench;

import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.hardware.usb.UsbConstants;
import android.hardware.usb.UsbDevice;
import android.hardware.usb.UsbDeviceConnection;
import android.hardware.usb.UsbEndpoint;
import android.hardware.usb.UsbInterface;
import android.hardware.usb.UsbManager;
import android.os.Build;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.HashMap;
import java.util.concurrent.atomic.AtomicBoolean;

@CapacitorPlugin(name = "UsbMidi")
public class UsbMidiPlugin extends Plugin {
    private UsbManager usb;
    private UsbDeviceConnection connection;
    private UsbInterface claimedInterface;
    private Thread reader;
    private final AtomicBoolean running = new AtomicBoolean(false);
    private PluginCall permissionCall;
    private UsbDevice waitingDevice;
    private BroadcastReceiver permissionReceiver;
    private String permissionAction;

    @Override
    public void load() {
        usb = (UsbManager) getContext().getSystemService(Context.USB_SERVICE);
        permissionAction = getContext().getPackageName() + ".USB_MIDI_PERMISSION";
        permissionReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                if (!permissionAction.equals(intent.getAction())) return;
                PluginCall call = permissionCall;
                UsbDevice device = waitingDevice;
                permissionCall = null;
                waitingDevice = null;
                if (call == null || device == null) return;
                if (intent.getBooleanExtra(UsbManager.EXTRA_PERMISSION_GRANTED, false)) openGranted(device, call);
                else call.reject("已拒绝 USB MIDI 权限。请允许访问钢琴后再重试。");
            }
        };
        IntentFilter filter = new IntentFilter(permissionAction);
        if (Build.VERSION.SDK_INT >= 33) getContext().registerReceiver(permissionReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
        else getContext().registerReceiver(permissionReceiver, filter);
    }

    @PluginMethod
    public void listDevices(PluginCall call) {
        JSArray devices = new JSArray();
        HashMap<String, UsbDevice> attached = usb.getDeviceList();
        for (UsbDevice device : attached.values()) {
            if (!hasMidiInput(device)) continue;
            JSObject item = new JSObject();
            item.put("id", String.valueOf(device.getDeviceId()));
            String name = device.getManufacturerName();
            if (name == null || name.trim().isEmpty()) name = "USB MIDI";
            String product = device.getProductName();
            if (product != null && !product.trim().isEmpty()) name += " · " + product;
            item.put("name", name);
            try { devices.put(item); } catch (Exception ignored) { }
        }
        JSObject result = new JSObject();
        result.put("devices", devices);
        call.resolve(result);
    }

    @PluginMethod
    public void open(PluginCall call) {
        String id = call.getString("id");
        UsbDevice device = findDevice(id);
        if (device == null || !hasMidiInput(device)) {
            call.reject("没有找到此 USB MIDI 设备。请检查 OTG 线和钢琴电源。");
            return;
        }
        if (usb.hasPermission(device)) {
            openGranted(device, call);
            return;
        }
        if (permissionCall != null) permissionCall.reject("USB MIDI 权限请求已被新的连接操作取代。");
        permissionCall = call;
        waitingDevice = device;
        Intent intent = new Intent(permissionAction);
        intent.setPackage(getContext().getPackageName());
        PendingIntent pending = PendingIntent.getBroadcast(getContext(), device.getDeviceId(), intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        usb.requestPermission(device, pending);
    }

    private void openGranted(UsbDevice device, PluginCall call) {
        closeInternal();
        UsbDeviceConnection next = usb.openDevice(device);
        if (next == null) {
            call.reject("Android 无法打开 USB MIDI 接口。请拔插数据线后重试。");
            return;
        }
        for (int i = 0; i < device.getInterfaceCount(); i++) {
            UsbInterface usbInterface = device.getInterface(i);
            if (usbInterface.getInterfaceClass() != UsbConstants.USB_CLASS_AUDIO || usbInterface.getInterfaceSubclass() != 3) continue;
            UsbEndpoint input = null;
            for (int e = 0; e < usbInterface.getEndpointCount(); e++) {
                UsbEndpoint endpoint = usbInterface.getEndpoint(e);
                if (endpoint.getDirection() == UsbConstants.USB_DIR_IN && endpoint.getType() == UsbConstants.USB_ENDPOINT_XFER_BULK) {
                    input = endpoint;
                    break;
                }
            }
            if (input == null) continue;
            if (!next.claimInterface(usbInterface, true)) continue;
            connection = next;
            claimedInterface = usbInterface;
            startReader(input, device.getDeviceId());
            JSObject result = new JSObject();
            result.put("opened", true);
            result.put("id", String.valueOf(device.getDeviceId()));
            call.resolve(result);
            return;
        }
        next.close();
        call.reject("此设备没有可读取的标准 USB MIDI 输入端口。");
    }

    private boolean hasMidiInput(UsbDevice device) {
        for (int i = 0; i < device.getInterfaceCount(); i++) {
            UsbInterface usbInterface = device.getInterface(i);
            if (usbInterface.getInterfaceClass() != UsbConstants.USB_CLASS_AUDIO || usbInterface.getInterfaceSubclass() != 3) continue;
            for (int e = 0; e < usbInterface.getEndpointCount(); e++) {
                UsbEndpoint endpoint = usbInterface.getEndpoint(e);
                if (endpoint.getDirection() == UsbConstants.USB_DIR_IN && endpoint.getType() == UsbConstants.USB_ENDPOINT_XFER_BULK) return true;
            }
        }
        return false;
    }

    private UsbDevice findDevice(String id) {
        if (id == null) return null;
        for (UsbDevice device : usb.getDeviceList().values()) if (id.equals(String.valueOf(device.getDeviceId()))) return device;
        return null;
    }

    private void startReader(UsbEndpoint endpoint, int deviceId) {
        running.set(true);
        reader = new Thread(() -> {
            byte[] packet = new byte[Math.max(64, endpoint.getMaxPacketSize())];
            while (running.get()) {
                UsbDeviceConnection active = connection;
                if (active == null) break;
                int length = active.bulkTransfer(endpoint, packet, packet.length, 100);
                if (length <= 0) continue;
                for (int offset = 0; offset + 3 < length; offset += 4) {
                    int status = packet[offset + 1] & 0xff;
                    int first = packet[offset + 2] & 0xff;
                    int second = packet[offset + 3] & 0xff;
                    int kind = status & 0xf0;
                    if (status < 0x80 || status >= 0xf0 || !(kind == 0x80 || kind == 0x90 || kind == 0xb0)) continue;
                    JSArray bytes = new JSArray();
                    try {
                        bytes.put(status);
                        bytes.put(first);
                        bytes.put(second);
                    } catch (Exception ignored) { continue; }
                    JSObject message = new JSObject();
                    message.put("deviceId", String.valueOf(deviceId));
                    message.put("data", bytes);
                    notifyListeners("midiMessage", message);
                }
            }
        }, "usb-midi-input");
        reader.setDaemon(true);
        reader.start();
    }

    @PluginMethod
    public void close(PluginCall call) {
        closeInternal();
        call.resolve();
    }

    private synchronized void closeInternal() {
        running.set(false);
        if (reader != null) {
            reader.interrupt();
            reader = null;
        }
        if (connection != null) {
            try { if (claimedInterface != null) connection.releaseInterface(claimedInterface); } catch (Exception ignored) { }
            connection.close();
            connection = null;
            claimedInterface = null;
        }
    }

    @Override
    protected void handleOnDestroy() {
        closeInternal();
        if (permissionReceiver != null) {
            try { getContext().unregisterReceiver(permissionReceiver); } catch (Exception ignored) { }
            permissionReceiver = null;
        }
        super.handleOnDestroy();
    }
}
