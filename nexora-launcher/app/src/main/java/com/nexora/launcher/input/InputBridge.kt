package com.nexora.launcher.input

import android.view.InputDevice
import android.view.KeyEvent
import android.view.MotionEvent
import com.nexora.launcher.bridge.NativeBridge
import java.util.concurrent.ConcurrentHashMap

/**
 * Translates Android hardware keyboard, external mouse, virtual keyboard/mouse,
 * touchpad, joystick, and touch-overlay inputs into GLFW-compatible events inside
 * libnexora_renderer.so without sending duplicate presses or blocking external devices.
 */
object InputBridge {
    private const val EVENT_MOUSE_MOVE = 3
    private const val EVENT_MOUSE_BUTTON = 4
    private const val EVENT_SCROLL = 5
    private const val EVENT_TOUCH = 6

    private const val ACTION_RELEASE = 0
    private const val ACTION_PRESS = 1
    private const val ACTION_REPEAT = 2
    private const val ACTION_MOVE = 3

    // Tracks which input sources currently hold each GLFW keycode/mouse button so
    // simultaneous touch + gamepad + hardware keyboard/mouse never emit duplicate events.
    private val keySources = ConcurrentHashMap<Int, MutableSet<String>>()
    private val mouseSources = ConcurrentHashMap<Int, MutableSet<String>>()

    @Volatile var virtualMouseEnabled: Boolean = true
    @Volatile var virtualKeyboardEnabled: Boolean = true
    @Volatile var mouseSensitivity: Float = 1.0f
    @Volatile var invertY: Boolean = false

    private var lastTouchX: Double = Double.NaN
    private var lastTouchY: Double = Double.NaN

    fun dispatchKeyWithSource(glfwKeycode: Int, pressed: Boolean, mods: Int, source: String, isRepeat: Boolean = false): Boolean {
        if (isRepeat && pressed) {
            return NativeBridge.nativeSendInputKey(glfwKeycode, ACTION_REPEAT, mods)
        }
        val holders = keySources.getOrPut(glfwKeycode) { ConcurrentHashMap.newKeySet() }
        return if (pressed) {
            val wasEmpty = holders.isEmpty()
            holders.add(source)
            if (wasEmpty) NativeBridge.nativeSendInputKey(glfwKeycode, ACTION_PRESS, mods) else true
        } else {
            holders.remove(source)
            if (holders.isEmpty()) {
                keySources.remove(glfwKeycode)
                NativeBridge.nativeSendInputKey(glfwKeycode, ACTION_RELEASE, mods)
            } else {
                true
            }
        }
    }

    fun dispatchMouseButtonWithSource(glfwButton: Int, pressed: Boolean, x: Double, y: Double, source: String): Boolean {
        val holders = mouseSources.getOrPut(glfwButton) { ConcurrentHashMap.newKeySet() }
        return if (pressed) {
            val wasEmpty = holders.isEmpty()
            holders.add(source)
            if (wasEmpty) {
                NativeBridge.nativeSendInputPointer(EVENT_MOUSE_BUTTON, glfwButton, ACTION_PRESS, x, y)
            } else {
                true
            }
        } else {
            holders.remove(source)
            if (holders.isEmpty()) {
                mouseSources.remove(glfwButton)
                NativeBridge.nativeSendInputPointer(EVENT_MOUSE_BUTTON, glfwButton, ACTION_RELEASE, x, y)
            } else {
                true
            }
        }
    }

    fun dispatchScroll(hScroll: Double, vScroll: Double): Boolean =
        NativeBridge.nativeSendInputPointer(EVENT_SCROLL, 0, ACTION_MOVE, hScroll, vScroll)

    fun dispatchRelativeLook(dx: Double, dy: Double): Boolean {
        val signedY = if (invertY) -dy else dy
        return NativeBridge.nativeSendInputPointer(
            EVENT_MOUSE_MOVE,
            0,
            ACTION_MOVE,
            dx * mouseSensitivity,
            signedY * mouseSensitivity
        )
    }

    /** External hardware keyboard passthrough (never interferes with other devices). */
    fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (event.isFromSource(InputDevice.SOURCE_GAMEPAD)) {
            return GamepadHandler.handleKeyEvent(event)
        }
        val glfwCode = mapAndroidKeyToGlfw(event.keyCode) ?: return false
        val mods = mapModifiers(event.metaState)
        return when (event.action) {
            KeyEvent.ACTION_DOWN -> dispatchKeyWithSource(glfwCode, true, mods, "hw_keyboard_${event.deviceId}", event.repeatCount > 0)
            KeyEvent.ACTION_UP -> dispatchKeyWithSource(glfwCode, false, mods, "hw_keyboard_${event.deviceId}", false)
            else -> false
        }
    }

    fun dispatchTouchOverlayButton(glfwKeycode: Int, pressed: Boolean): Boolean =
        dispatchKeyWithSource(glfwKeycode, pressed, 0, "touch_overlay")

    fun dispatchMotionEvent(event: MotionEvent): Boolean {
        if (event.isFromSource(InputDevice.SOURCE_JOYSTICK) || event.isFromSource(InputDevice.SOURCE_GAMEPAD)) {
            return GamepadHandler.handleMotionEvent(event)
        }

        val isMouse = event.isFromSource(InputDevice.SOURCE_MOUSE)
        val sourceId = if (isMouse) "hw_mouse_${event.deviceId}" else "touch_${event.getPointerId(event.actionIndex)}"

        return when (event.actionMasked) {
            MotionEvent.ACTION_DOWN, MotionEvent.ACTION_POINTER_DOWN -> {
                val idx = event.actionIndex
                if (isMouse) {
                    val btn = when {
                        event.actionButton == MotionEvent.BUTTON_SECONDARY -> 1
                        event.actionButton == MotionEvent.BUTTON_TERTIARY -> 2
                        else -> 0
                    }
                    dispatchMouseButtonWithSource(btn, true, event.getX(idx).toDouble(), event.getY(idx).toDouble(), sourceId)
                } else {
                    lastTouchX = event.getX(idx).toDouble()
                    lastTouchY = event.getY(idx).toDouble()
                    NativeBridge.nativeSendInputPointer(EVENT_TOUCH, event.getPointerId(idx), ACTION_PRESS, lastTouchX, lastTouchY)
                }
            }
            MotionEvent.ACTION_UP, MotionEvent.ACTION_POINTER_UP, MotionEvent.ACTION_CANCEL -> {
                val idx = event.actionIndex
                if (isMouse) {
                    val btn = when {
                        event.actionButton == MotionEvent.BUTTON_SECONDARY -> 1
                        event.actionButton == MotionEvent.BUTTON_TERTIARY -> 2
                        else -> 0
                    }
                    dispatchMouseButtonWithSource(btn, false, event.getX(idx).toDouble(), event.getY(idx).toDouble(), sourceId)
                } else {
                    lastTouchX = Double.NaN
                    lastTouchY = Double.NaN
                    NativeBridge.nativeSendInputPointer(EVENT_TOUCH, event.getPointerId(idx), ACTION_RELEASE, event.getX(idx).toDouble(), event.getY(idx).toDouble())
                }
            }
            MotionEvent.ACTION_MOVE, MotionEvent.ACTION_HOVER_MOVE -> {
                val x = event.x.toDouble()
                val y = event.y.toDouble()
                if (isMouse) {
                    NativeBridge.nativeSendInputPointer(EVENT_MOUSE_MOVE, 0, ACTION_MOVE, x, y)
                } else if (!lastTouchX.isNaN() && !lastTouchY.isNaN()) {
                    val dx = x - lastTouchX
                    val dy = y - lastTouchY
                    lastTouchX = x
                    lastTouchY = y
                    dispatchRelativeLook(dx, dy)
                } else {
                    lastTouchX = x
                    lastTouchY = y
                    NativeBridge.nativeSendInputPointer(EVENT_TOUCH, event.getPointerId(0), ACTION_MOVE, x, y)
                }
            }
            MotionEvent.ACTION_SCROLL -> {
                val hScroll = event.getAxisValue(MotionEvent.AXIS_HSCROLL).toDouble()
                val vScroll = event.getAxisValue(MotionEvent.AXIS_VSCROLL).toDouble()
                dispatchScroll(hScroll, vScroll)
            }
            else -> false
        }
    }

    private fun mapModifiers(metaState: Int): Int {
        var mods = 0
        if (metaState and KeyEvent.META_SHIFT_ON != 0) mods = mods or 0x0001
        if (metaState and KeyEvent.META_CTRL_ON != 0) mods = mods or 0x0002
        if (metaState and KeyEvent.META_ALT_ON != 0) mods = mods or 0x0004
        return mods
    }

    private fun mapAndroidKeyToGlfw(keyCode: Int): Int? = when (keyCode) {
        KeyEvent.KEYCODE_W -> 87
        KeyEvent.KEYCODE_A -> 65
        KeyEvent.KEYCODE_S -> 83
        KeyEvent.KEYCODE_D -> 68
        KeyEvent.KEYCODE_E -> 69
        KeyEvent.KEYCODE_Q -> 81
        KeyEvent.KEYCODE_F -> 70
        KeyEvent.KEYCODE_T -> 84
        KeyEvent.KEYCODE_SPACE -> 32
        KeyEvent.KEYCODE_ESCAPE -> 256
        KeyEvent.KEYCODE_ENTER -> 257
        KeyEvent.KEYCODE_TAB -> 258
        KeyEvent.KEYCODE_DEL -> 259
        KeyEvent.KEYCODE_SHIFT_LEFT -> 340
        KeyEvent.KEYCODE_SHIFT_RIGHT -> 344
        KeyEvent.KEYCODE_CTRL_LEFT -> 341
        KeyEvent.KEYCODE_CTRL_RIGHT -> 345
        KeyEvent.KEYCODE_1 -> 49
        KeyEvent.KEYCODE_2 -> 50
        KeyEvent.KEYCODE_3 -> 51
        KeyEvent.KEYCODE_4 -> 52
        KeyEvent.KEYCODE_5 -> 53
        KeyEvent.KEYCODE_6 -> 54
        KeyEvent.KEYCODE_7 -> 55
        KeyEvent.KEYCODE_8 -> 56
        KeyEvent.KEYCODE_9 -> 57
        KeyEvent.KEYCODE_F1 -> 290
        KeyEvent.KEYCODE_F3 -> 292
        KeyEvent.KEYCODE_F5 -> 294
        KeyEvent.KEYCODE_F11 -> 300
        else -> null
    }
}
