"""Export the E2E journey declarations for the native drivers and Storybook."""

import argparse

from keyboard_e2e.journeys import export

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Fail on drift without updating the file")
    try:
        export(check=parser.parse_args().check)
    except ValueError as exc:
        parser.error(str(exc))
