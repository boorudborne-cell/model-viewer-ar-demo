using UnityEngine;
using UnityEngine.XR.Interaction.Toolkit;
using UnityEngine.XR.Interaction.Toolkit.Interactables;
using UnityEngine.XR.Interaction.Toolkit.Interactors;
using UnityEngine.XR.Interaction.Toolkit.Transformers;

namespace Task7
{
    /// <summary>
    /// XRI Grab Transformer: когда куб приклеен к AR-поверхности,
    /// ограничивает перетаскивание через XRGrabInteractable плоскостью этой поверхности,
    /// чтобы куб плавно скользил по столу/полу и не отрывался в воздух.
    /// Вне AR (или пока поверхность не найдена) не вмешивается.
    /// </summary>
    [RequireComponent(typeof(XRGrabInteractable))]
    public class SurfaceSnapGrabTransformer : XRBaseGrabTransformer
    {
        public WebXRARSurfacePlacer surfacePlacer;

        private Vector3 _grabPlaneOffset;
        private bool _hasGrabOffset;

        protected override RegistrationMode registrationMode => RegistrationMode.SingleAndMultiple;

        private void Awake()
        {
            if (surfacePlacer == null) surfacePlacer = GetComponent<WebXRARSurfacePlacer>();
        }

        public override void OnGrab(XRGrabInteractable grabInteractable)
        {
            base.OnGrab(grabInteractable);
            _hasGrabOffset = false;

            if (surfacePlacer == null || !surfacePlacer.IsAnchoredToSurface) return;

            if (TryIntersectInteractorRay(grabInteractable, out Vector3 hitPoint))
            {
                _grabPlaneOffset = surfacePlacer.SurfacePoint - hitPoint;
                _hasGrabOffset = true;
            }
        }

        public override void Process(
            XRGrabInteractable grabInteractable,
            XRInteractionUpdateOrder.UpdatePhase updatePhase,
            ref Pose targetPose,
            ref Vector3 localScale)
        {
            if (surfacePlacer == null || !surfacePlacer.IsAnchoredToSurface) return;

            if (updatePhase == XRInteractionUpdateOrder.UpdatePhase.Dynamic &&
                TryIntersectInteractorRay(grabInteractable, out Vector3 hitPoint))
            {
                Vector3 desiredPoint = _hasGrabOffset ? hitPoint + _grabPlaneOffset : hitPoint;
                surfacePlacer.MoveSurfacePoint(desiredPoint);
            }

            targetPose.position = surfacePlacer.GetSnappedWorldPosition();
            targetPose.rotation = surfacePlacer.GetSnappedWorldRotation();
        }

        private bool TryIntersectInteractorRay(XRGrabInteractable grabInteractable, out Vector3 point)
        {
            point = Vector3.zero;
            var interactors = grabInteractable.interactorsSelecting;
            if (interactors == null || interactors.Count == 0) return false;

            if (!(interactors[0] is XRRayInteractor rayInteractor)) return false;

            Transform originTransform = rayInteractor.rayOriginTransform != null
                ? rayInteractor.rayOriginTransform
                : rayInteractor.transform;

            Ray ray = new Ray(originTransform.position, originTransform.forward);
            Plane surfacePlane = new Plane(surfacePlacer.SurfaceNormal, surfacePlacer.SurfacePoint);

            if (!surfacePlane.Raycast(ray, out float enter)) return false;
            if (enter < 0.2f || enter > surfacePlacer.maxDragDistance) return false;

            point = ray.GetPoint(enter);
            return true;
        }
    }
}
