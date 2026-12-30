package com.nexora.launcher.input

import android.view.InputDevice
import android.view.KeyEvent
import android.view.MotionEvent
import kotlin.math.abs

/**
 * Handles Bluetooth, USB, PlayStation (DualShock/DualSense), Xbox, and Generic HID
 * controllers with analog deadzone, hysteresis, and anti-duplicate dispatch through InputBridge.
 */
object GamepadHandler {
    private const val VENDOR_MICROSOFT = 0x045E
    private const val VENDOR_SONY = 0x054C

    @Volatile var deadzone: Float = 0.16f
    @Volatile var lookSensitivity: Float = 12.0f
    @Volatile var triggerThreshold: Float = 0.45f

    private var leftTriggerDown = false
    private var rightTriggerDown = false

    fun detectControllerFamily(device: InputDevice?): String {
        if (device == null) return "unknown"
        return when (device.vendorId) {
            VENDOR_MICROSOFT -> "xbox"
            VENDOR_SONY -> "playstation"
            else -> "generic_hid"
        }
    }

    fun handleKeyEvent(event: KeyEvent): Boolean {
        val glfwCode = when (event.keyCode) {
            KeyEvent.KEYCODE_BUTTON_A -> 32 // Space
            KeyEvent.KEYCODE_BUTTON_B -> 81 // Q
            KeyEvent.KEYCODE_BUTTON_X -> 69 // E
            KeyEvent.KEYCODE_BUTTON_Y -> 70 // F
            KeyEvent.KEYCODE_BUTTON_THUMBL -> 341 // Ctrl
            KeyEvent.KEYCODE_BUTTON_THUMBR -> 340 // Shift
            KeyEvent.KEYCODE_BUTTON_START -> 256 // ESC
            KeyEvent.KEYCODE_BUTTON_SELECT -> 258 // Tab
            KeyEvent.KEYCODE_DPAD_UP -> 294 // F5
            KeyEvent.KEYCODE_DPAD_DOWN -> 290 // F1
            KeyEvent.KEYCODE_DPAD_LEFT -> 292 // F3
            KeyEvent.KEYCODE_DPAD_RIGHT -> 84 // T
            KeyEvent.KEYCODE_BUTTON_L1 -> {
                if (event.action == KeyEvent.ACTION_DOWN) InputBridge.dispatchScroll(0.0, 1.0)
                return true
            }
            KeyEvent.KEYCODE_BUTTON_R1 -> {
                if (event.action == KeyEvent.ACTION_DOWN) InputBridge.dispatchScroll(0.0, -1.0)
                return true
            }
            else -> return false
        }
        val source = "gamepad_${detectControllerFamily(event.device)}_${event.deviceId}"
        return when (event.action) {
            KeyEvent.ACTION_DOWN -> InputBridge.dispatchKeyWithSource(glfwCode, true, 0, source, event.repeatCount > 0)
            KeyEvent.ACTION_UP -> InputBridge.dispatchKeyWithSource(glfwCode, false, 0, source, false)
            else -> false
        }
    }

    fun handleMotionEvent(event: MotionEvent): Boolean {
        if (event.actionMasked != MotionEvent.ACTION_MOVE) return false
        val source = "gamepad_${detectControllerFamily(event.device)}_${event.deviceId}"

        // Left analog stick -> WASD with deadzone
        val lx = applyDeadzone(event.getAxisValue(MotionEvent.AXIS_X))
        val ly = applyDeadzone(event.getAxisValue(MotionEvent.AXIS_Y))
        InputBridge.dispatchKeyWithSource(87, ly < -0.35f, 0, "${source}_ly_up")
        InputBridge.dispatchKeyWithSource(83, ly > 0.35f, 0, "${source}_ly_down")
        InputBridge.dispatchKeyWithSource(65, lx < -0.35f, 0, "${source}_lx_left")
        InputBridge.dispatchKeyWithSource(68, lx > 0.35f, 0, "${source}_lx_right")

        // Right analog stick -> relative camera look
        val rx = applyDeadzone(event.getAxisValue(MotionEvent.AXIS_Z))
        val ry = applyDeadzone(event.getAxisValue(MotionEvent.AXIS_RZ))
        if (rx != 0f || ry != 0f) {
            InputBridge.dispatchRelativeLook((rx * lookSensitivity).toDouble(), (ry * lookSensitivity).toDouble())
        }

        // Analog triggers (L2/LT -> Right Click, R2/RT -> Left Click)
        val lt = maxOf(event.getAxisValue(MotionEvent.AXIS_LTRIGGER), event.getAxisValue(MotionEvent.AXIS_BRAKE))
        val rt = maxOf(event.getAxisValue(MotionEvent.AXIS_RTRIGGER), event.getAxisValue(MotionEvent.AXIS_GAS))
        val nextLt = lt >= triggerThreshold
        val nextRt = rt >= triggerThreshold
        if (nextLt != leftTriggerDown) {
            leftTriggerDown = nextLt
            InputBridge.dispatchMouseButtonWithSource(1, nextLt, 0.0, 0.0, "${source}_l2")
        }
        if (nextRt != rightTriggerDown) {
            rightTriggerDown = nextRt
            InputBridge.dispatchMouseButtonWithSource(0, nextRt, 0.0, 0.0, "${source}_r2")
        }
        return true
    }

    private fun applyDeadzone(value: Float): Float =
        if (abs(value) < deadzone) 0f else value
}
