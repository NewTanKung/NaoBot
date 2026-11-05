"""
GPU compatibility test script for NaoBot voice-service.
Checks:
1. PyTorch CUDA availability and device name.
2. Architecture support (sm_120 / Blackwell or sm_89 etc.).
3. CTranslate2 CUDA device availability.
4. Suggests whether faster-whisper or transformers is the best backend.
"""
import sys

def main():
    print("=" * 60)
    print("NaoBot Voice-Service: Hardware & CUDA Compatibility Check")
    print("=" * 60)

    # 1. Check PyTorch
    torch_cuda_ok = False
    try:
        import torch
        print(f"[OK] PyTorch version: {torch.__version__}")
        print(f"     CUDA available in PyTorch: {torch.cuda.is_available()}")
        if torch.cuda.is_available():
            device_name = torch.cuda.get_device_name(0)
            cap = torch.cuda.get_device_capability(0)
            vram_gb = torch.cuda.get_device_properties(0).total_memory / (1024**3)
            print(f"     GPU: {device_name}")
            print(f"     Compute Capability: sm_{cap[0]}{cap[1]}")
            print(f"     Total VRAM: {vram_gb:.2f} GB")
            torch_cuda_ok = True

            # Quick tensor allocation test
            try:
                x = torch.zeros((10, 10), device="cuda")
                _ = x + 1.0
                print(f"     [OK] CUDA tensor computation succeeded.")
            except Exception as e:
                print(f"     [WARN] CUDA tensor allocation failed: {e}")
                torch_cuda_ok = False
    except ImportError:
        print("[WARN] PyTorch is not yet installed.")

    # 2. Check CTranslate2 (used by faster-whisper)
    ct2_cuda_ok = False
    try:
        import ctranslate2
        cuda_count = ctranslate2.get_cuda_device_count()
        print(f"\n[OK] CTranslate2 version: {ctranslate2.__version__}")
        print(f"     CTranslate2 CUDA devices: {cuda_count}")
        if cuda_count > 0:
            ct2_cuda_ok = True
            print("     [OK] CTranslate2 can use your GPU directly!")
        else:
            print("     [INFO] CTranslate2 does not detect CUDA device (common on newer Blackwell/sm_120 chips).")
            print("            Voice-service will seamlessly use the transformers engine on GPU or CPU faster-whisper.")
    except ImportError:
        print("\n[INFO] CTranslate2 / faster-whisper not yet installed.")

    # 3. Recommendation
    print("\n" + "=" * 60)
    if ct2_cuda_ok:
        print("RECOMMENDED STT_BACKEND: faster-whisper (GPU accelerated)")
    elif torch_cuda_ok:
        print("RECOMMENDED STT_BACKEND: transformers (GPU accelerated with PyTorch)")
    else:
        print("RECOMMENDED STT_BACKEND: faster-whisper (CPU mode)")
    print("=" * 60)

if __name__ == "__main__":
    main()
