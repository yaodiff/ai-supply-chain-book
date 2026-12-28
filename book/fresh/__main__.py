import argparse
import json

from .bread import experiment as bread
from .batches import experiment as batches


def main():
    chapters = {"05": bread, "06": batches}
    parser = argparse.ArgumentParser()
    parser.add_argument("chapter", choices=chapters)
    chapter = parser.parse_args().chapter
    print(json.dumps(chapters[chapter](), ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
