import os
import sys
import glob

# On Windows, register pip-installed NVIDIA CUDA/cuDNN DLL directories
if sys.platform == "win32":
    sp = os.path.join(sys.prefix, "Lib", "site-packages", "nvidia")
    if os.path.exists(sp):
        for d in glob.glob(os.path.join(sp, "*", "bin")):
            try:
                os.add_dll_directory(d)
                os.environ["PATH"] = d + os.pathsep + os.environ["PATH"]
            except Exception:
                pass
