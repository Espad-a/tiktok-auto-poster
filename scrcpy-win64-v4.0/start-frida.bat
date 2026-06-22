@echo off
adb shell su -c "/data/local/tmp/frida-server &"
echo Frida server started!
timeout /t 2