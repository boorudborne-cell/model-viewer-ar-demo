using UnityEngine;
using UnityEngine.Rendering;
using WebXR;

namespace Task7
{
    /// <summary>
    /// Приклеивает куб-артефакт к горизонтальной реальной поверхности в WebXR AR
    /// через viewer hit-test в пространстве local-floor (том же, что и TrackedPoseDriver камеры).
    ///
    /// - В AR скрывает куб на время первичного сканирования, чтобы он не висел в воздухе.
    /// - Фильтрует шумные/вертикальные попадания (оставляет ровные поверхности: пол, стол).
    /// - Плавно ведёт 3D-ретикл (кольцо + точка) по поверхности.
    /// - После короткой стабилизации (или сразу по тапу) ставит куб нижней гранью
    ///   точно на поверхность и включает мягкую контактную тень под основанием.
    /// </summary>
    [DefaultExecutionOrder(90)]
    public class WebXRARSurfacePlacer : MonoBehaviour
    {
        [Header("Ссылки")]
        public Transform xrRig;
        public Transform artifact;
        public Transform viewer;
        public ViewerSpaceAnchor viewerAnchor;
        public ArtifactInteractionFeedback feedback;
        public Material reticleMaterial;

        [Header("Фильтрация и приклеивание")]
        [Tooltip("Автоматически поставить куб после стабилизации первой найденной поверхности.")]
        public bool autoStickOnFirstSurface = true;

        [Tooltip("Сколько стабильных кадров подряд требуется перед авто-постановкой.")]
        public int stableFramesRequired = 10;

        [Tooltip("Минимальный Y-компонент нормали (0.78 ≈ наклон до 38° от горизонтали).")]
        [Range(0.5f, 0.99f)]
        public float minHorizontalNormalY = 0.78f;

        [Tooltip("Минимальная и максимальная дистанция до найденной поверхности, м.")]
        public float minSurfaceDistance = 0.25f;
        public float maxSurfaceDistance = 6.0f;

        [Tooltip("Максимальная дистанция скольжения по поверхности при перетаскивании, м.")]
        public float maxDragDistance = 8f;

        [Tooltip("Плавность скольжения куба по поверхности при перетаскивании.")]
        [Range(1f, 40f)]
        public float dragSmoothness = 22f;

        [Tooltip("Плавность движения ретикла по поверхности.")]
        [Range(1f, 40f)]
        public float reticleSmoothness = 18f;

        [Tooltip("Начальный поворот куба вокруг вертикали (добавляется к направлению на камеру), °.")]
        public float initialYawDegrees = 32f;

        private bool _inAR;
        private bool _hitTestActive;
        private bool _hasActiveHit;
        private Vector3 _rawHitWorldPos;
        private Quaternion _rawHitWorldRot = Quaternion.identity;
        private Vector3 _smoothedHitPos;
        private Quaternion _smoothedHitRot = Quaternion.identity;
        private bool _hasSmoothedHit;

        private int _stableHitCount;
        private Vector3 _prevStableSample;
        private float _lastValidHitTime = -10f;

        private bool _anchoredToSurface;
        private Vector3 _surfacePoint;
        private Quaternion _surfaceRotation = Quaternion.identity;
        private float _yawOffset;

        private GameObject _reticleObject;
        private Transform _reticleTransform;
        private GameObject _shadowObject;
        private Texture2D _shadowTexture;
        private Material _shadowMaterial;

        private MeshRenderer _artifactRenderer;
        private Collider _artifactCollider;

        public bool IsInAR => _inAR;
        public bool HasActiveHit => _hasActiveHit;
        public bool IsAnchoredToSurface => _anchoredToSurface;
        public Vector3 SurfacePoint => _surfacePoint;
        public Vector3 SurfaceNormal => _surfaceRotation * Vector3.up;
        public Quaternion SurfaceRotation => _surfaceRotation;
        public Vector3 LastHitPosition => _hasSmoothedHit ? _smoothedHitPos : _rawHitWorldPos;
        public Quaternion LastHitRotation => _hasSmoothedHit ? _smoothedHitRot : _rawHitWorldRot;

        private void Awake()
        {
            if (artifact == null) artifact = transform;
            if (xrRig == null) xrRig = transform.parent;
            if (viewer == null && Camera.main != null) viewer = Camera.main.transform;
            if (viewerAnchor == null) viewerAnchor = GetComponent<ViewerSpaceAnchor>();
            if (feedback == null) feedback = GetComponent<ArtifactInteractionFeedback>();

            _artifactRenderer = artifact.GetComponent<MeshRenderer>();
            _artifactCollider = artifact.GetComponent<Collider>();
            _yawOffset = initialYawDegrees;

            EnsureReticle();
            EnsureContactShadow();
            SetReticleVisible(false);
            SetShadowVisible(false);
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

        private void OnDestroy()
        {
            if (_shadowTexture != null) Destroy(_shadowTexture);
            if (_shadowMaterial != null) Destroy(_shadowMaterial);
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

            if (!_inAR) return;

            // Если hit-test давно не давал валидной плоскости — скрываем ретикл.
            bool reticleActive = _hasActiveHit && (Time.unscaledTime - _lastValidHitTime < 0.35f);
            SetReticleVisible(reticleActive);

            if (reticleActive && _reticleTransform != null && _hasSmoothedHit)
            {
                Vector3 up = _smoothedHitRot * Vector3.up;
                _reticleTransform.SetPositionAndRotation(
                    _smoothedHitPos + up * 0.002f,
                    _smoothedHitRot);

                float baseScale = _anchoredToSurface ? 0.72f : 1.0f;
                float pulse = baseScale * (1f + 0.05f * Mathf.Sin(Time.time * 4.5f));
                _reticleTransform.localScale = Vector3.one * pulse;
            }
        }

        private void OnEnterAR(WebXRManager manager)
        {
            _inAR = true;
            _hasActiveHit = false;
            _hasSmoothedHit = false;
            _anchoredToSurface = false;
            _stableHitCount = 0;

            if (viewer == null && Camera.main != null) viewer = Camera.main.transform;
            if (viewerAnchor != null) viewerAnchor.ReleaseAnchor();

            // Скрываем куб, пока ARCore не найдёт ровную поверхность — не висит перед глазами.
            SetArtifactVisible(false);
            SetShadowVisible(false);
            SetReticleVisible(false);

            if (manager != null && !_hitTestActive)
            {
                manager.StartViewerHitTest();
                _hitTestActive = true;
                Debug.Log("[Task7] AR started — plane viewer hit-test enabled");
            }
        }

        private void OnExitAR()
        {
            _inAR = false;
            _hasActiveHit = false;
            _hasSmoothedHit = false;
            _anchoredToSurface = false;
            _stableHitCount = 0;

            StopHitTestIfNeeded();
            SetReticleVisible(false);
            SetShadowVisible(false);
            SetArtifactVisible(true);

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
            if (!_inAR || hitPose == null || !hitPose.available)
            {
                _hasActiveHit = false;
                _stableHitCount = 0;
                return;
            }

            Vector3 worldPos;
            Quaternion worldRot;
            if (xrRig != null)
            {
                worldPos = xrRig.TransformPoint(hitPose.position);
                worldRot = xrRig.rotation * hitPose.rotation;
            }
            else
            {
                worldPos = hitPose.position;
                worldRot = hitPose.rotation;
            }

            // Отсекаем вертикальные/перевёрнутые поверхности (ножки стула, стены, потолок).
            Vector3 normal = worldRot * Vector3.up;
            if (normal.y < minHorizontalNormalY)
            {
                _hasActiveHit = false;
                _stableHitCount = 0;
                return;
            }

            // Отсекаем слишком близкие или слишком далёкие выбросы ARCore.
            Transform cam = viewer != null ? viewer : (Camera.main != null ? Camera.main.transform : null);
            if (cam != null)
            {
                float dist = Vector3.Distance(cam.position, worldPos);
                if (dist < minSurfaceDistance || dist > maxSurfaceDistance)
                {
                    _hasActiveHit = false;
                    _stableHitCount = 0;
                    return;
                }
            }

            _rawHitWorldPos = worldPos;
            _rawHitWorldRot = NormalizeHorizontalRotation(worldRot);
            _hasActiveHit = true;
            _lastValidHitTime = Time.unscaledTime;

            if (!_hasSmoothedHit || Vector3.Distance(_smoothedHitPos, _rawHitWorldPos) > 0.6f)
            {
                _smoothedHitPos = _rawHitWorldPos;
                _smoothedHitRot = _rawHitWorldRot;
                _hasSmoothedHit = true;
            }
            else
            {
                float t = 1f - Mathf.Exp(-reticleSmoothness * Time.deltaTime);
                _smoothedHitPos = Vector3.Lerp(_smoothedHitPos, _rawHitWorldPos, t);
                _smoothedHitRot = Quaternion.Slerp(_smoothedHitRot, _rawHitWorldRot, t);
            }

            // Проверяем стабильность попаданий перед первой авто-постановкой.
            if (autoStickOnFirstSurface && !_anchoredToSurface)
            {
                if (_stableHitCount == 0 || Vector3.Distance(_prevStableSample, _rawHitWorldPos) < 0.08f)
                {
                    _stableHitCount++;
                }
                else
                {
                    _stableHitCount = 1;
                }
                _prevStableSample = _rawHitWorldPos;

                if (_stableHitCount >= stableFramesRequired)
                {
                    PlaceOnSurface(_smoothedHitPos, _smoothedHitRot, true);
                    Debug.Log($"[Task7] Auto-snapped artifact to stable AR surface at {_smoothedHitPos}");
                }
            }
        }

        /// <summary>
        /// Приклеивает куб к текущей точке hit-test (ретиклу), если поверхность найдена.
        /// </summary>
        public bool TryPlaceAtCurrentHit(bool flash = true)
        {
            if (!_inAR || !_hasActiveHit || !_hasSmoothedHit) return false;
            PlaceOnSurface(_smoothedHitPos, _smoothedHitRot, flash);
            Debug.Log($"[Task7] Placed artifact on AR surface at {_smoothedHitPos}");
            return true;
        }

        /// <summary>
        /// Приклеивает куб нижней гранью к указанной точке и ориентации поверхности.
        /// </summary>
        public void PlaceOnSurface(Vector3 surfacePoint, Quaternion surfaceRotation, bool flash = true)
        {
            _anchoredToSurface = true;
            _surfacePoint = surfacePoint;
            _surfaceRotation = NormalizeHorizontalRotation(surfaceRotation);

            // Поворачиваем куб аккуратно к камере (+32°), чтобы были видны две грани и объём.
            Transform cam = viewer != null ? viewer : (Camera.main != null ? Camera.main.transform : null);
            if (cam != null)
            {
                Vector3 toCam = Vector3.ProjectOnPlane(cam.position - surfacePoint, Vector3.up);
                if (toCam.sqrMagnitude > 0.001f)
                {
                    Quaternion facingCam = Quaternion.LookRotation(toCam.normalized, Vector3.up);
                    float camYaw = facingCam.eulerAngles.y;
                    float surfYaw = _surfaceRotation.eulerAngles.y;
                    _yawOffset = Mathf.DeltaAngle(surfYaw, camYaw) + initialYawDegrees;
                }
            }

            if (viewerAnchor != null)
                viewerAnchor.ReleaseAnchor();

            SetArtifactVisible(true);
            SetShadowVisible(true);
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
            float halfHeight = artifact != null ? artifact.localScale.y * 0.5f : 0.11f;
            return _surfacePoint + SurfaceNormal * halfHeight;
        }

        public Quaternion GetSnappedWorldRotation()
        {
            return _surfaceRotation * Quaternion.Euler(0f, _yawOffset, 0f);
        }

        /// <summary>
        /// Сброс: в AR приклеивает куб к текущей поверхности (или начинает заново сканировать),
        /// вне AR возвращает в viewer-space.
        /// </summary>
        public void ResetSurfaceState()
        {
            _yawOffset = initialYawDegrees;
            _stableHitCount = 0;

            if (_inAR)
            {
                if (_hasActiveHit && _hasSmoothedHit)
                {
                    PlaceOnSurface(_smoothedHitPos, _smoothedHitRot, true);
                }
                else
                {
                    _anchoredToSurface = false;
                    SetArtifactVisible(false);
                    SetShadowVisible(false);
                }
            }
            else
            {
                _anchoredToSurface = false;
                SetArtifactVisible(true);
                SetShadowVisible(false);
                if (viewerAnchor != null) viewerAnchor.ResetToViewer();
            }
        }

        private void SetArtifactVisible(bool visible)
        {
            if (_artifactRenderer != null) _artifactRenderer.enabled = visible;
            if (_artifactCollider != null) _artifactCollider.enabled = visible;
            if (!visible && feedback != null && feedback.outlineRenderer != null)
                feedback.outlineRenderer.enabled = false;
        }

        private void SetShadowVisible(bool visible)
        {
            if (_shadowObject != null && _shadowObject.activeSelf != visible)
                _shadowObject.SetActive(visible);
        }

        private void SetReticleVisible(bool visible)
        {
            if (_reticleObject != null && _reticleObject.activeSelf != visible)
                _reticleObject.SetActive(visible);
        }

        private static Quaternion NormalizeHorizontalRotation(Quaternion raw)
        {
            // Выравниваем нормаль строго вверх для горизонтальных поверхностей,
            // чтобы куб и ретикл стояли ровно, без дрожи от шума ARCore.
            Vector3 fwd = Vector3.ProjectOnPlane(raw * Vector3.forward, Vector3.up);
            if (fwd.sqrMagnitude < 0.001f) fwd = Vector3.forward;
            return Quaternion.LookRotation(fwd.normalized, Vector3.up);
        }

        private void EnsureReticle()
        {
            if (_reticleObject != null) return;

            _reticleObject = new GameObject("AR Surface Reticle");
            if (xrRig != null) _reticleObject.transform.SetParent(xrRig, false);
            _reticleObject.layer = LayerMask.NameToLayer("Ignore Raycast");
            _reticleTransform = _reticleObject.transform;

            Material mat = reticleMaterial != null ? reticleMaterial : CreateFallbackReticleMaterial();

            // Внешнее кольцо.
            var filter = _reticleObject.AddComponent<MeshFilter>();
            filter.sharedMesh = BuildRingMesh(0.068f, 0.088f, 44);
            var renderer = _reticleObject.AddComponent<MeshRenderer>();
            renderer.sharedMaterial = mat;
            renderer.shadowCastingMode = ShadowCastingMode.Off;
            renderer.receiveShadows = false;

            // Центральная точка — чётко показывает место приклеивания.
            var dot = new GameObject("CenterDot");
            dot.transform.SetParent(_reticleTransform, false);
            dot.layer = _reticleObject.layer;
            var dotFilter = dot.AddComponent<MeshFilter>();
            dotFilter.sharedMesh = BuildRingMesh(0.0f, 0.016f, 20);
            var dotRenderer = dot.AddComponent<MeshRenderer>();
            dotRenderer.sharedMaterial = mat;
            dotRenderer.shadowCastingMode = ShadowCastingMode.Off;
            dotRenderer.receiveShadows = false;
        }

        private void EnsureContactShadow()
        {
            if (_shadowObject != null || artifact == null) return;

            _shadowObject = new GameObject("ContactShadow");
            _shadowObject.transform.SetParent(artifact, false);
            _shadowObject.transform.localPosition = new Vector3(0f, -0.501f, 0f);
            _shadowObject.transform.localRotation = Quaternion.Euler(90f, 0f, 0f);
            _shadowObject.transform.localScale = new Vector3(1.65f, 1.65f, 1f);
            _shadowObject.layer = LayerMask.NameToLayer("Ignore Raycast");

            var filter = _shadowObject.AddComponent<MeshFilter>();
            filter.sharedMesh = BuildQuadMesh();

            _shadowTexture = BuildSoftShadowTexture(64);
            Shader shader = Shader.Find("Sprites/Default");
            if (shader == null) shader = Shader.Find("Universal Render Pipeline/Unlit");
            _shadowMaterial = new Material(shader) { name = "ContactShadowMat" };
            _shadowMaterial.mainTexture = _shadowTexture;
            if (_shadowMaterial.HasProperty("_Color")) _shadowMaterial.SetColor("_Color", Color.white);

            var renderer = _shadowObject.AddComponent<MeshRenderer>();
            renderer.sharedMaterial = _shadowMaterial;
            renderer.shadowCastingMode = ShadowCastingMode.Off;
            renderer.receiveShadows = false;
        }

        private static Texture2D BuildSoftShadowTexture(int size)
        {
            var tex = new Texture2D(size, size, TextureFormat.RGBA32, false)
            {
                wrapMode = TextureWrapMode.Clamp,
                filterMode = FilterMode.Bilinear
            };
            float half = (size - 1) * 0.5f;
            for (int y = 0; y < size; y++)
            {
                for (int x = 0; x < size; x++)
                {
                    float nx = (x - half) / half;
                    float ny = (y - half) / half;
                    // Скруглённый квадрат + радиальное затухание для естественной контактной тени куба.
                    float sqDist = Mathf.Max(Mathf.Abs(nx), Mathf.Abs(ny));
                    float radDist = Mathf.Sqrt(nx * nx + ny * ny);
                    float d = Mathf.Lerp(sqDist, radDist, 0.55f);
                    float alpha = Mathf.Clamp01(1f - Mathf.SmoothStep(0.32f, 1.0f, d)) * 0.58f;
                    tex.SetPixel(x, y, new Color(0f, 0f, 0f, alpha));
                }
            }
            tex.Apply();
            return tex;
        }

        private static Mesh BuildQuadMesh()
        {
            var mesh = new Mesh { name = "ContactShadowQuad" };
            mesh.vertices = new[]
            {
                new Vector3(-0.5f, -0.5f, 0f),
                new Vector3( 0.5f, -0.5f, 0f),
                new Vector3( 0.5f,  0.5f, 0f),
                new Vector3(-0.5f,  0.5f, 0f)
            };
            mesh.uv = new[]
            {
                new Vector2(0f, 0f),
                new Vector2(1f, 0f),
                new Vector2(1f, 1f),
                new Vector2(0f, 1f)
            };
            mesh.triangles = new[] { 0, 2, 1, 0, 3, 2 };
            mesh.RecalculateNormals();
            mesh.RecalculateBounds();
            return mesh;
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
