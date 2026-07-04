# Add project specific ProGuard rules here.
# You can control the set of applied configuration files using the
# proguardFiles setting in build.gradle.
#
# For more details, see
#   http://developer.android.com/guide/developing/tools/proguard.html

# Keep Capacitor and its plugins intact to prevent JS-to-Native bridge breakdown
-keep class com.getcapacitor.** { *; }
-keep interface com.getcapacitor.** { *; }

# Keep Cordova plugins (if any are used)
-keep class com.ionicframework.cordova.** { *; }
-keep class org.apache.cordova.** { *; }

# Maintain the webkit JavascriptInterface annotation and annotated methods
-keepattributes *Annotation*,EnclosingMethod,InnerClasses,Signature
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}

# Preserve line number and source file information for meaningful production crash stacks
-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile

