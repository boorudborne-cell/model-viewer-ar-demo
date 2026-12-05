using UnityEngine;
using UnityEngine.Rendering;
using WebXR;

namespace Task7
{
    /// <summary>
    /// Приклеивает куб-артефакт к реальным поверхностям в WebXR AR через viewer hit-test.
    /// При входе в AR автоматически запускает WebXRManager.StartViewerHitTest(),
    /// отображает 3D-ретикл на найденной поверхности и при первом обнаружении
    /// приклеивает куб к поверхности (нижней гранью точно в точку касания).
    /// </summary>
    [DefaultExecutionOrder(90)]
    public class WebXRARSurfacePlacer : MonoBehaviour
    {
        [Header("Ссылки")]
        public Transform xrRig;
        public Transform artifact;
        public ViewerSpaceAnchor viewerAnchor;
        public ArtifactInteractionFeedback feedback;
        public Material reticleMaterial;

        [Header("Параметры поверхности")]
        [Tooltip("Автоматически приклеить куб к первой найденной поверхности в AR.")]
        public bool autoStickOnFirstSurface = true;

        [Tooltip("Максимальная дистанция скольжения по поверхности при перетаскивании, м.")]
        public float maxDragDistance = 8f;

        [Tooltip("Плавность скольжения по поверхности при перетаскивании.")]
        [Range(1f, 40f)]
        public float dragSmoothness = 22f;

        [Tooltip("Начальный поворот куба вокруг нормали поверхности, °.")]
        public float initialYawDegrees = 45f;

        private bool _inAR;
        private bool _hitTestActive;
        private bool _hasActiveHit;
        private Vector3 _lastHitWorldPos;
        private Quaternion _lastHitWorldRot = Quaternion.identity;

        private bool _anchoredToSurface;
        private Vector3 _surfacePoint;
        private Quaternion _surfaceRotation = Quaternion.identity;
        private float _yawOffset;

        private GameObject _reticleObject;
        private Transform _reticleTransform;

        public bool IsInAR => _inAR;
        public bool HasActiveHit => _hasActiveHit;
        public bool IsAnchoredToSurface => _anchoredToSurface;
        public Vector3 SurfacePoint => _surfacePoint;
        public Vector3 SurfaceNormal => _surfaceRotation * Vector3.up;
        public Quaternion SurfaceRotation => _surfaceRotation;
        public Vector3 LastHitPosition => _lastHitWorldPos;
        public Quaternion LastHitRotation => _lastHitWorldRot;

        private void Awake()
        {
            if (artifact == null) artifact = transform;
            if (xrRig == null) xrRig = transform.parent;
            if (viewerAnchor == null) viewerAnchor = GetComponent<ViewerSpaceAnchor>();
            if (feedback == null) feedback = GetComponent<ArtifactInteractionFeedback>();
            _yawOffset = initialYawDegrees;

            EnsureReticle();
            SetReticleVisible(false);
        }

        private void OnEnable()
        {
            WebXRManager.OnViewerHitTestUpdate += OnViewerHitTestUpdate;
        }

        private void OnDisable()
        {
            WebXRManager.OnViewerHitTestUpdate -= OnViewerHitTestUpdate;
            StopHitTestIfNeeded();
        }

        private void Update()
        {
            WebXRManager manager = WebXRManager.Instance;
            bool nowInAR = manager != null && manager.XRState == WebXRState.AR;

            if (nowInAR && !_inAR)
            {
                OnEnterAR(manager);
            }
            else if (!nowInAR && _inAR)
            {
                OnExitAR();
            }

            if (_inAR && _hasActiveHit && _reticleTransform != null)
            {
                Vector3 up = _lastHitWorldRot * Vector3.up;
                _reticleTransform.SetPositionAndRotation(
                    _lastHitWorldPos + up * 0.003f,
                    _lastHitWorldRot);

                // Лёгкая пульсация ретикла, чтобы было видно живое отслеживание поверхности.
                float pulse = 1f + 0.06f * Mathf.Sin(Time.time * 4.5f);
                _reticleTransform.localScale = Vector3.one * pulse;
            }
        }

        private void OnEnterAR(WebXRManager manager)
        {
            _inAR = true;
            _hasActiveHit = false;
            _anchoredToSurface = false;
            SetReticleVisible(false);

            if (manager != null && !_hitTestActive)
            {
                manager.StartViewerHitTest();
                _hitTestActive = true;
                Debug.Log("[Task7] AR started — viewer hit-test enabled");
            }
        }

        private void OnExitAR()
        {
            _inAR = false;
            _hasActiveHit = false;
            _anchoredToSurface = false;
            StopHitTestIfNeeded();
            SetReticleVisible(false);

            if (viewerAnchor != null)
                viewerAnchor.ResetToViewer();

            Debug.Log("[Task7] AR exited — hit-test stopped");
        }

        private void StopHitTestIfNeeded()
        {
            if (!_hitTestActive) return;
            _hitTestActive = false;
            if (WebXRManager.Instance != null)
                WebXRManager.Instance.StopViewerHitTest();
        }

        private void OnViewerHitTestUpdate(WebXRHitPoseData hitPose)
        {
            bool valid = hitPose != null && hitPose.available;
            _hasActiveHit = valid;
            SetReticleVisible(_inAR && valid);

            if (!valid) return;

            if (xrRig != null)
            {
                _lastHitWorldPos = xrRig.TransformPoint(hitPose.position);
                _lastHitWorldRot = xrRig.rotation * hitPose.rotation;
            }
            else
            {
                _lastHitWorldPos = hitPose.position;
                _lastHitWorldRot = hitPose.rotation;
            }

            if (autoStickOnFirstSurface && !_anchoredToSurface)
            {
                PlaceOnSurface(_lastHitWorldPos, _lastHitWorldRot, true);
                Debug.Log($"[Task7] Auto-snapped artifact to AR surface at {_lastHitWorldPos}");
            }
        }

        /// <summary>
        /// Приклеивает куб к текущей точке hit-test (ретиклу), если поверхность найдена.
        /// </summary>
        public bool TryPlaceAtCurrentHit(bool flash = true)
        {
            if (!_inAR || !_hasActiveHit) return false;
            PlaceOnSurface(_lastHitWorldPos, _lastHitWorldRot, flash);
            Debug.Log($"[Task7] Placed artifact on AR surface at {_lastHitWorldPos}");
            return true;
        }

        /// <summary>
        /// Приклеивает куб нижней гранью к указанной точке и ориентации поверхности.
        /// </summary>
        public void PlaceOnSurface(Vector3 surfacePoint, Quaternion surfaceRotation, bool flash = true)
        {
            _anchoredToSurface = true;
            _surfacePoint = surfacePoint;
            _surfaceRotation = NormalizeSurfaceRotation(surfaceRotation);

            if (viewerAnchor != null)
                viewerAnchor.ReleaseAnchor();

            RefreshSurfaceSnap();

            if (flash && feedback != null)
                feedback.Flash();
        }

        /// <summary>
        /// Плавно двигает точку привязки по плоскости поверхности при перетаскивании.
        /// </summary>
        public void MoveSurfacePoint(Vector3 targetPoint, bool immediate = false)
        {
            if (!_anchoredToSurface) return;

            if (immediate)
            {
                _surfacePoint = targetPoint;
            }
            else
            {
                float t = 1f - Mathf.Exp(-dragSmoothness * Time.deltaTime);
                _surfacePoint = Vector3.Lerp(_surfacePoint, targetPoint, t);
            }
        }

        /// <summary>
        /// Пересчитывает позицию и поворот куба с учётом текущего масштаба,
        /// чтобы нижняя грань всегда оставалась ровно на поверхности.
        /// </summary>
        public void RefreshSurfaceSnap()
        {
            if (!_anchoredToSurface || artifact == null) return;
            artifact.SetPositionAndRotation(GetSnappedWorldPosition(), GetSnappedWorldRotation());
        }

        public Vector3 GetSnappedWorldPosition()
        {
            float halfHeight = artifact != null ? artifact.localScale.y * 0.5f : 0.15f;
            return _surfacePoint + SurfaceNormal * halfHeight;
        }

        public Quaternion GetSnappedWorldRotation()
        {
            return _surfaceRotation * Quaternion.Euler(0f, _yawOffset, 0f);
        }

        /// <summary>
        /// Сброс: в AR приклеивает куб к текущей поверхности (или ждёт новую),
        /// вне AR возвращает в viewer-space.
        /// </summary>
        public void ResetSurfaceState()
        {
            _yawOffset = initialYawDegrees;

            if (_inAR)
            {
                if (_hasActiveHit)
                {
                    PlaceOnSurface(_lastHitWorldPos, _lastHitWorldRot, true);
                }
                else
                {
                    _anchoredToSurface = false;
                    if (viewerAnchor != null) viewerAnchor.ResetToViewer();
                }
            }
            else
            {
                _anchoredToSurface = false;
                if (viewerAnchor != null) viewerAnchor.ResetToViewer();
            }
        }

        private static Quaternion NormalizeSurfaceRotation(Quaternion raw)
        {
            // Для почти горизонтальных поверхностей выравниваем нормаль строго вверх,
            // чтобы куб стоял ровно и не дрожал от шума ARCore.
            Vector3 up = raw * Vector3.up;
            if (up.y > 0.92f)
            {
                Vector3 fwd = Vector3.ProjectOnPlane(raw * Vector3.forward, Vector3.up);
                if (fwd.sqrMagnitude < 0.001f) fwd = Vector3.forward;
                return Quaternion.LookRotation(fwd.normalized, Vector3.up);
            }

            return raw;
        }

        private void EnsureReticle()
        {
            if (_reticleObject != null) return;

            _reticleObject = new GameObject("AR Surface Reticle");
            if (xrRig != null) _reticleObject.transform.SetParent(xrRig, false);
            _reticleObject.layer = LayerMask.NameToLayer("Ignore Raycast");
            _reticleTransform = _reticleObject.transform;

            var filter = _reticleObject.AddComponent<MeshFilter>();
            filter.sharedMesh = BuildRingMesh(0.065f, 0.095f, 40);

            var renderer = _reticleObject.AddComponent<MeshRenderer>();
            renderer.sharedMaterial = reticleMaterial != null ? reticleMaterial : CreateFallbackReticleMaterial();
            renderer.shadowCastingMode = ShadowCastingMode.Off;
            renderer.receiveShadows = false;
        }

        private void SetReticleVisible(bool visible)
        {
            if (_reticleObject != null && _reticleObject.activeSelf != visible)
                _reticleObject.SetActive(visible);
        }

        private static Material CreateFallbackReticleMaterial()
        {
            Shader shader = Shader.Find("Universal Render Pipeline/Unlit");
            if (shader == null) shader = Shader.Find("Unlit/Color");
            var mat = new Material(shader) { name = "ARSurfaceReticleRuntime" };
            var color = new Color(0.18f, 0.96f, 0.72f, 1f);
            if (mat.HasProperty("_BaseColor")) mat.SetColor("_BaseColor", color);
            if (mat.HasProperty("_Color")) mat.SetColor("_Color", color);
            if (mat.HasProperty("_Cull")) mat.SetFloat("_Cull", 0f);
            return mat;
        }

        private static Mesh BuildRingMesh(float innerRadius, float outerRadius, int segments)
        {
            var mesh = new Mesh { name = "SurfaceReticleRing" };
            int vertCount = segments * 2;
            var vertices = new Vector3[vertCount];
            var normals = new Vector3[vertCount];
            var triangles = new int[segments * 6];

            for (int i = 0; i < segments; i++)
            {
                float angle = (i / (float)segments) * Mathf.PI * 2f;
                float cos = Mathf.Cos(angle);
                float sin = Mathf.Sin(angle);

                int v = i * 2;
                vertices[v] = new Vector3(cos * innerRadius, 0f, sin * innerRadius);
                vertices[v + 1] = new Vector3(cos * outerRadius, 0f, sin * outerRadius);
                normals[v] = Vector3.up;
                normals[v + 1] = Vector3.up;

                int next = ((i + 1) % segments) * 2;
                int t = i * 6;
                triangles[t] = v;
                triangles[t + 1] = v + 1;
                triangles[t + 2] = next + 1;

                triangles[t + 3] = v;
                triangles[t + 4] = next + 1;
                triangles[t + 5] = next;
            }

            mesh.vertices = vertices;
            mesh.normals = normals;
            mesh.triangles = triangles;
            mesh.RecalculateBounds();
            return mesh;
        }
    }
}
