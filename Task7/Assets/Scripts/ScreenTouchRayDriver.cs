using UnityEngine;
using UnityEngine.InputSystem;
using UnityEngine.XR.Interaction.Toolkit.Interactables;
using UnityEngine.XR.Interaction.Toolkit.Interactors;

namespace Task7
{

    [RequireComponent(typeof(XRRayInteractor))]
    public class ScreenTouchRayDriver : MonoBehaviour
    {
        public Camera viewer;
        public WebXRSessionController sessionController;
        public ArtifactReset artifact;
        public WebXRARSurfacePlacer surfacePlacer;

        [Tooltip("Максимальная длина луча, м.")]
        public float maxDistance = 10f;

        [Tooltip("Слои, по которым ищется объект. По умолчанию все, кроме Ignore Raycast.")]
        public LayerMask raycastMask = ~0;

        private XRRayInteractor _rayInteractor;
        private bool _dragging;
        private float _lastTapTime = -10f;
        private Vector2 _lastTapPosition;

        public bool IsDragging => _dragging;

        private void Awake()
        {
            _rayInteractor = GetComponent<XRRayInteractor>();
            if (viewer == null) viewer = Camera.main;
            if (sessionController == null && viewer != null)
                sessionController = viewer.GetComponent<WebXRSessionController>();
            if (surfacePlacer == null) surfacePlacer = FindFirstObjectByType<WebXRARSurfacePlacer>();

            _rayInteractor.lineType = XRRayInteractor.LineType.StraightLine;
            _rayInteractor.maxRaycastDistance = maxDistance;
            _rayInteractor.enableUIInteraction = false;
            _rayInteractor.hitClosestOnly = true;

            // Линии экранного луча нет: пользователь видит только подсветку куба.
            var line = GetComponent<LineRenderer>();
            if (line != null) line.enabled = false;
            var lineVisual = GetComponent<UnityEngine.XR.Interaction.Toolkit.Interactors.Visuals.XRInteractorLineVisual>();
            if (lineVisual != null) lineVisual.enabled = false;

            raycastMask &= ~(1 << LayerMask.NameToLayer("Ignore Raycast"));
        }

        private void Update()
        {
            if (viewer == null) return;

            if (!TryGetPointer(out Vector2 screenPosition, out bool pressed, out bool pressedThisFrame,
                    out bool releasedThisFrame, out bool multiTouch))
            {
                EndDrag();
                UpdateRay(new Vector2(Screen.width * 0.5f, Screen.height * 0.5f));
                return;
            }

            if (multiTouch)
            {
                // Два пальца — это pinch. Захват отпускаем, им управляет PinchScaleGesture.
                EndDrag();
                UpdateRay(screenPosition);
                return;
            }

            UpdateRay(screenPosition);

            if (pressedThisFrame && !TryStartDrag(screenPosition))
            {
                if (!RegisterTap(screenPosition) &&
                    surfacePlacer != null && surfacePlacer.IsInAR && surfacePlacer.HasActiveHit)
                {
                    surfacePlacer.TryPlaceAtCurrentHit(true);
                }
            }

            if (releasedThisFrame)
                EndDrag();
        }

        private bool TryGetPointer(out Vector2 position, out bool pressed, out bool pressedThisFrame,
            out bool releasedThisFrame, out bool multiTouch)
        {
            position = new Vector2(Screen.width * 0.5f, Screen.height * 0.5f);
            pressed = pressedThisFrame = releasedThisFrame = multiTouch = false;

            var touchscreen = Touchscreen.current;
            if (touchscreen != null && touchscreen.touches.Count > 0)
            {
                var touch = touchscreen.touches[0];
                if (touch.press.isPressed || touch.press.wasPressedThisFrame || touch.press.wasReleasedThisFrame)
                {
                    position = touch.position.ReadValue();
                    pressed = touch.press.isPressed;
                    pressedThisFrame = touch.press.wasPressedThisFrame;
                    releasedThisFrame = touch.press.wasReleasedThisFrame;
                    multiTouch = touchscreen.touches.Count > 1 &&
                                 touchscreen.touches[1].press.isPressed;
                    return true;
                }

                // Тачскрин есть, но касания нет — на десктопе пробуем мышь.
            }

            var mouse = Mouse.current;
            if (mouse != null)
            {
                position = mouse.position.ReadValue();
                pressed = mouse.leftButton.isPressed;
                pressedThisFrame = mouse.leftButton.wasPressedThisFrame;
                releasedThisFrame = mouse.leftButton.wasReleasedThisFrame;
                return pressed || pressedThisFrame || releasedThisFrame;
            }

            return false;
        }

        private Ray BuildScreenRay(Vector2 screenPosition)
        {
            if (sessionController != null)
                return sessionController.ScreenPointToARRay(screenPosition);
            return viewer.ScreenPointToRay(screenPosition);
        }

        private void UpdateRay(Vector2 screenPosition)
        {
            Ray ray = BuildScreenRay(screenPosition);

            // XRRayInteractor берёт origin из своего Transform, а направление — из forward.
            transform.SetPositionAndRotation(ray.origin, Quaternion.LookRotation(ray.direction, Vector3.up));
        }

        private bool TryStartDrag(Vector2 screenPosition)
        {
            Ray ray = BuildScreenRay(screenPosition);
            if (!Physics.Raycast(ray, out RaycastHit hit, maxDistance, raycastMask,
                    QueryTriggerInteraction.Ignore))
                return false;

            var grab = hit.collider.GetComponentInParent<XRGrabInteractable>();
            if (grab == null) return false;

            IXRSelectInteractable selectable = grab;
            _rayInteractor.StartManualInteraction(selectable);
            _dragging = true;

            var feedback = grab.GetComponent<ArtifactInteractionFeedback>();
            if (feedback != null) feedback.Flash();

            Debug.Log("[Task7] Touch ray drag started: " + grab.name);
            return true;
        }

        /// <summary>Принудительно завершает захват (вызывается при старте pinch).</summary>
        public void CancelDrag()
        {
            EndDrag();
        }

        private void EndDrag()
        {
            if (!_dragging) return;
            _rayInteractor.EndManualInteraction();
            _dragging = false;
            Debug.Log("[Task7] Touch ray drag ended");
        }

        private bool RegisterTap(Vector2 position)
        {
            if (Time.unscaledTime - _lastTapTime <= 0.38f &&
                Vector2.Distance(position, _lastTapPosition) < 80f)
            {
                if (artifact != null)
                {
                    artifact.ResetToViewer();
                    Debug.Log("[Task7] Double tap: artifact reset");
                }
                _lastTapTime = -10f;
                return true;
            }

            _lastTapTime = Time.unscaledTime;
            _lastTapPosition = position;
            return false;
        }
    }
}