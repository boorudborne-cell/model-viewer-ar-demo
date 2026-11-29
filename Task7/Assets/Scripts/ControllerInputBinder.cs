using UnityEngine;
using UnityEngine.InputSystem;
using UnityEngine.XR.Interaction.Toolkit;

namespace Task7
{
    /// <summary>
    /// Привязывает ActionBasedController к устройствам WebXRController,
    /// которые создаёт webxr-interactions (bridge) из WebXR Input System.
    /// Действия создаются в рантайме, поэтому не нужен отдельный .inputactions asset.
    /// </summary>
    [DefaultExecutionOrder(-200)]
    [RequireComponent(typeof(ActionBasedController))]
    public class ControllerInputBinder : MonoBehaviour
    {
        public enum Hand
        {
            Left,
            Right
        }

        public Hand hand = Hand.Right;

#pragma warning disable 0618 // ActionBasedController помечен Obsolete в XRI 3, но полностью работает.
        private ActionBasedController _controller;
#pragma warning restore 0618

        private InputAction _position;
        private InputAction _rotation;
        private InputAction _trackingState;
        private InputAction _isTracked;
        private InputAction _select;
        private InputAction _activate;

        private void Awake()
        {
#pragma warning disable 0618
            _controller = GetComponent<ActionBasedController>();
#pragma warning restore 0618

            string usage = hand == Hand.Left ? "LeftHand" : "RightHand";
            string device = "<XRController>{" + usage + "}";

            _position = new InputAction(usage + "/PointerPosition", InputActionType.Value,
                device + "/pointerPosition", expectedControlType: "Vector3");
            _rotation = new InputAction(usage + "/PointerRotation", InputActionType.Value,
                device + "/pointerRotation", expectedControlType: "Quaternion");
            _trackingState = new InputAction(usage + "/TrackingState", InputActionType.Value,
                device + "/trackingState", expectedControlType: "Integer");
            _isTracked = new InputAction(usage + "/IsTracked", InputActionType.Button,
                device + "/isTracked");
            _isTracked.wantsInitialStateCheck = true;

            _select = new InputAction(usage + "/Select", InputActionType.Button);
            _select.AddBinding(device + "/triggerButton");
            _select.AddBinding(device + "/gripButton");
            _select.wantsInitialStateCheck = true;

            _activate = new InputAction(usage + "/Activate", InputActionType.Button);
            _activate.AddBinding(device + "/triggerButton");
            _activate.wantsInitialStateCheck = true;

#pragma warning disable 0618
            _controller.positionAction = new InputActionProperty(_position);
            _controller.rotationAction = new InputActionProperty(_rotation);
            _controller.trackingStateAction = new InputActionProperty(_trackingState);
            _controller.isTrackedAction = new InputActionProperty(_isTracked);
            _controller.selectAction = new InputActionProperty(_select);
            _controller.activateAction = new InputActionProperty(_activate);
            _controller.enableInputTracking = true;
            _controller.enableInputActions = true;
#pragma warning restore 0618
        }

        private void OnEnable()
        {
            _position?.Enable();
            _rotation?.Enable();
            _trackingState?.Enable();
            _isTracked?.Enable();
            _select?.Enable();
            _activate?.Enable();
        }

        private void OnDisable()
        {
            _position?.Disable();
            _rotation?.Disable();
            _trackingState?.Disable();
            _isTracked?.Disable();
            _select?.Disable();
            _activate?.Disable();
        }

        private void OnDestroy()
        {
            _position?.Dispose();
            _rotation?.Dispose();
            _trackingState?.Dispose();
            _isTracked?.Dispose();
            _select?.Dispose();
            _activate?.Dispose();
        }
    }
}