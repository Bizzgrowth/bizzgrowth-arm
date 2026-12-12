import sys
import warnings

# google-genai trae cadenas con escapes inválidos: el aviso ensucia la salida de la consola.
warnings.filterwarnings("ignore", category=SyntaxWarning)

from evals.cli import main  # noqa: E402

sys.exit(main())
