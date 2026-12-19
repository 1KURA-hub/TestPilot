import argparse
import subprocess

if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--case", type=int, required=True)
    subprocess.run(
        [
            "docker",
            "compose",
            "-f",
            "docker-compose.dev.yml",
            "exec",
            "-T",
            "api",
            "python",
            "-m",
            "seeds.datagen_eval",
            str(parser.parse_args().case),
        ],
        check=True,
    )
